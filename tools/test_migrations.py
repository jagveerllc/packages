"""The shared migration scripts (shared/services/backend/scripts), with a stand-in for dotnet."""
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import textwrap
import unittest

SCRIPTS = Path(__file__).resolve().parents[1] / 'shared/services/backend/scripts'
DOTNET = '''#!/usr/bin/env bash
echo "$*" >> "$LOG"
case "$*" in
  *has-pending-model-changes*Changed*) echo "Changes have been made to the model"; exit 1 ;;
esac
'''


class Migrations(unittest.TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.write('CHANGELOG.md', '# Changelog\n\n## 0.3.0 (2027-01-02)\n\n- New.\n\n## 0.2.0 (2027-01-01)\n\n## 0.1.0 (2026-12-31)\n')
        self.write('backend/Demo.Api/Demo.Api.csproj', '<PackageReference Include="Microsoft.EntityFrameworkCore.Design" />')
        self.write('backend/Demo.Infrastructure/Demo.Infrastructure.csproj', '')
        self.write('backend/Demo.Infrastructure/Migrations/DemoDbContextModelSnapshot.cs', '')
        self.write('bin/dotnet', DOTNET).chmod(0o755)
        shutil.copytree(SCRIPTS, self.root / 'backend/scripts')
        self.log = self.root / 'log'

    def write(self, path, text):
        file = self.root / path
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_text(text)
        return file

    def migration(self, up, name='20270102000000_Change', down='migrationBuilder.DropColumn(name: "New", table: "Things");'):
        self.write(f'backend/Demo.Infrastructure/Migrations/{name}.cs', textwrap.dedent('''\
            public partial class Change : Migration
            {
                /// <inheritdoc />
                protected override void Up(MigrationBuilder migrationBuilder)
                {
                    %s
                }

                /// <inheritdoc />
                protected override void Down(MigrationBuilder migrationBuilder)
                {
                    %s
                }
            }
            ''') % (up, down))

    def run_script(self, name, *args):
        environment = {**os.environ, 'PATH': f'{self.root}/bin:{os.environ["PATH"]}', 'LOG': str(self.log)}
        return subprocess.run([self.root / 'backend/scripts' / name, *args], capture_output=True, text=True, env=environment)

    def check(self, up, **more):
        self.migration(up, **more)
        return self.run_script('check-migrations.sh')

    def test_what_only_adds_passes(self):
        done = self.check('''migrationBuilder.AddColumn<string>(name: "New", table: "Things", type: "text", nullable: false, defaultValue: "");
            migrationBuilder.DropIndex(name: "IX_Things_Name", table: "Things");
            migrationBuilder.AlterColumn<string>(name: "Name", table: "Things", type: "character varying(200)", nullable: true,
                oldClrType: typeof(string), oldType: "character varying(100)", oldNullable: false);
            migrationBuilder.Sql("UPDATE \\"Things\\" SET \\"New\\" = 'dropped'");''')
        self.assertEqual((done.returncode, done.stdout), (0, 'ok       DemoDbContext\n'), done)

    def test_what_takes_something_away_fails(self):
        for statement in (
            'migrationBuilder.DropColumn(name: "Old", table: "Things");',
            'migrationBuilder.DropTable(\n    name: "Things");',
            'migrationBuilder.RenameColumn(name: "Old", table: "Things", newName: "New");',
            'migrationBuilder.RenameTable(name: "Things", newName: "Items");',
            'migrationBuilder.AlterColumn<string>(name: "Old", table: "Things", type: "text", nullable: false, defaultValue: "", '
            'oldClrType: typeof(string), oldType: "text", oldNullable: true);',
            'migrationBuilder.AlterColumn<Guid>(name: "Old", table: "Things", type: "uuid", nullable: false, '
            'oldClrType: typeof(string), oldType: "text");',
            'migrationBuilder.Sql("""\n    ALTER TABLE "Things"\n      drop column "Old";\n    """);',
            'migrationBuilder.Sql("ALTER TABLE \\"Things\\" RENAME TO \\"Items\\"");',
            '// The old one goes; nobody reads it.\nmigrationBuilder.DropColumn(name: "Old", table: "Things");',
        ):
            with self.subTest(statement):
                done = self.check(statement)
                self.assertEqual(done.returncode, 1, done)
                self.assertIn('FAILED   Demo.Infrastructure/Migrations/20270102000000_Change.cs: ', done.stdout)
                self.assertIn('Safe since <the earlier release>', done.stdout)

    def test_the_release_that_stopped_using_it_has_to_be_an_earlier_one(self):
        statement = '// Safe since %s: nothing reads it.\n        migrationBuilder.DropColumn(name: "Old", table: "Things");'
        self.assertEqual(self.check(statement % '0.2.0').returncode, 0)
        self.assertEqual(self.check(statement % '0.1.0').returncode, 0)
        for release in ('0.3.0', '0.2.1', '2.0'):
            done = self.check(statement % release)
            self.assertEqual(done.returncode, 1, release)
            self.assertIn(release + ' has to be a release before the newest section', done.stdout)

    def test_a_line_counts_for_its_statement_only(self):
        done = self.check('''// Safe since 0.2.0
            migrationBuilder.DropColumn(name: "Old", table: "Things");
            migrationBuilder.DropColumn(name: "Used", table: "Things");''')
        self.assertEqual(done.returncode, 1)
        self.assertIn('"Used"', done.stdout)
        self.assertNotIn('"Old"', done.stdout)

    def test_migrations_from_before_the_rule_are_left_out(self):
        done = self.check('migrationBuilder.DropTable(name: "Things");', name='20261222000000_Change')
        self.assertEqual(done.returncode, 0, done)

    def test_a_missing_migration_fails(self):
        self.write('backend/Demo.Infrastructure/Migrations/ChangedDbContext/ChangedDbContextModelSnapshot.cs', '')
        done = self.run_script('check-migrations.sh', '--configuration', 'Release', '--no-build')
        self.assertEqual(done.returncode, 1)
        self.assertIn('FAILED   ChangedDbContext: ', done.stdout)
        self.assertIn('ok       DemoDbContext', done.stdout)
        self.assertNotIn('\nbuild ', self.log.read_text())

    def test_adds_a_migration_where_the_model_changed(self):
        self.write('backend/Demo.Infrastructure/Migrations/ChangedDbContext/ChangedDbContextModelSnapshot.cs', '')
        done = self.run_script('add-migration.sh', 'NewThings')
        self.assertEqual(done.returncode, 0, done)
        added = [line for line in self.log.read_text().splitlines() if ' add ' in line]
        self.assertEqual(added, ['ef migrations add NewThings --context ChangedDbContext --no-build --project Demo.Infrastructure'
                                 ' --startup-project Demo.Api'])
        self.assertEqual(self.run_script('add-migration.sh', 'new-things').returncode, 2)


if __name__ == '__main__':
    unittest.main()
