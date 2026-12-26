using System.Text.Json;
using Jagveer.Platform.Runtime.Tools;
using Xunit;

namespace Jagveer.Platform.Runtime.Tests;

public class ToolSchemaTests
{
    private static readonly JsonElement Search = ToolSchema.Root(ToolSchema.Obj("What to look for.",
        ToolSchema.Req("query", ToolSchema.Str("Words.", maxLength: 5, minLength: 1)),
        ToolSchema.Req("sort", ToolSchema.OneOf(["newest", "best"])),
        ToolSchema.Opt("limit", ToolSchema.Int(1, 50)),
        ToolSchema.Opt("kind", ToolSchema.OneOf(["post", "event"])),
        ToolSchema.Opt("after", ToolSchema.Id()),
        ToolSchema.Opt("tags", ToolSchema.List(ToolSchema.Str(), maxItems: 2, minItems: 1)),
        ToolSchema.Opt("inside", ToolSchema.Obj(ToolSchema.Req("deep", ToolSchema.Bool()))),
        ToolSchema.Opt("inputs", ToolSchema.AnyObj())));

    private static JsonElement Json(string json) => JsonSerializer.Deserialize<JsonElement>(json);

    [Fact]
    public void RequiresFiniteNumbersAndTimestampOffsets()
    {
        Assert.NotEmpty(SchemaCheck.Input(Json("""{"type":"number"}"""), Json("1e400")));
        var timestamp = Json("""{"type":"string","format":"date-time"}""");
        Assert.NotEmpty(SchemaCheck.Input(timestamp, Json("\"2026-03-22T12:00:00\"")));
        Assert.NotEmpty(SchemaCheck.Input(timestamp, Json("\"2026-02-30T12:00:00Z\"")));
        Assert.Empty(SchemaCheck.Input(timestamp, Json("\"2026-03-22T12:00:00.321+01:00\"")));
    }

    private static string? Error(string more) => ToolSchema.FindError(Json($$"""{"query": "a", "sort": "best"{{more}}}"""), Search);

    [Theory]
    [InlineData("")]
    [InlineData(""", "limit": null, "kind": null, "after": null, "tags": null, "inside": null""")]
    [InlineData(""", "limit": 50, "kind": "post", "after": "0b6c0c5e-0d0b-4b8e-9d4e-3f8b1c2a9d10", "tags": ["x"], "inside": {"deep": true}, "inputs": {"any": [1]}""")]
    [InlineData(""", "limit": 3.0""")]
    public void WhatFitsHasNoError(string more) => Assert.Null(Error(more));

    [Theory]
    [InlineData(""", "limit": 51""", "input.limit: must be at most 50")]
    [InlineData(""", "limit": 0""", "input.limit: must be at least 1")]
    [InlineData(""", "limit": 1.5""", "input.limit: must be an integer or null, not a number")]
    [InlineData(", \"limit\": \"9 secret\"", "input.limit: must be an integer or null, not a string")]
    [InlineData(", \"kind\": \"news\"", "input.kind: must be one of post, event")]
    [InlineData(", \"after\": \"0b6c0c5e0d0b4b8e9d4e3f8b1c2a9d10\"", "input.after: must be a UUID")]
    [InlineData(""", "tags": []""", "input.tags: must have at least 1 items")]
    [InlineData(""", "tags": ["a", "b", "c"]""", "input.tags: must have at most 2 items")]
    [InlineData(""", "tags": ["a", 2]""", "input.tags[1]: must be a string, not a number")]
    [InlineData(""", "inside": {}""", "input.inside.deep: is required")]
    [InlineData(""", "other": 1""", "input.other: is not a known property")]
    public void AnErrorSaysWhereAndWhat(string more, string error) => Assert.Equal(error, Error(more));

    [Fact]
    public void SeveralProblemsAreSaidAtOnce()
    {
        Assert.Equal("input.query: is required; input.sort: is required (newest, best)", ToolSchema.FindError(Json("{}"), Search));
        Assert.Equal("input: must be an object, not an array", ToolSchema.FindError(Json("[]"), Search));
        Assert.Equal("input: must be an object, not null", ToolSchema.FindError(default, Search));
        Assert.Equal(2, ToolSchema.FindError(Json("""{"query": "", "sort": "x", "limit": 0, "a": 1, "b": 2}"""), Search)!.Count(c => c == ';'));
        Assert.Contains(new string('n', 60) + "…: is not", Error($", \"{new string('n', 500)}\": 1"));
    }

    [Fact]
    public void AnEmojiIsOneCharacter()
    {
        Assert.Null(ToolSchema.FindError(Json("""{"query": "😀😀😀😀😀", "sort": "best"}"""), Search));
        Assert.Equal("input.query: must have at most 5 characters", ToolSchema.FindError(Json("""{"query": "😀😀😀😀😀😀", "sort": "best"}"""), Search));
        Assert.Equal("input.query: must not be empty", ToolSchema.FindError(Json("""{"query": "", "sort": "best"}"""), Search));
    }

    [Fact]
    public void ASchemaFromAFileMayUseMoreWords()
    {
        var schema = Json("""
            {
              "$defs": { "step": { "type": "object", "required": ["dt"], "properties": { "dt": { "type": "number", "exclusiveMinimum": 0, "exclusiveMaximum": 1 } } } },
              "type": "object",
              "properties": {
                "step": { "$ref": "#/$defs/step" },
                "file": { "type": "string", "pattern": "^[a-z.]+$" },
                "seed": { "anyOf": [{ "type": "integer" }, { "type": "string", "const": "random" }] }
              },
              "additionalProperties": { "type": "boolean" }
            }
            """);
        Assert.Empty(ToolSchema.FindUnchecked(schema));
        Assert.Equal(["oneOf"], ToolSchema.FindUnchecked(Json("""{"properties": {"a": {"items": {"oneOf": []}}}}""")));
        Assert.Null(ToolSchema.FindError(Json("""{"step": {"dt": 0.5}, "file": "a.csv", "seed": "random", "more": true}"""), schema));

        string? Problem(string json) => ToolSchema.FindError(Json(json), schema);
        Assert.Equal("input.step.dt: must be more than 0", Problem("""{"step": {"dt": 0}}"""));
        Assert.Equal("input.step.dt: must be less than 1", Problem("""{"step": {"dt": 1}}"""));
        Assert.Equal("input.step.dt: is required", Problem("""{"step": {}}"""));
        Assert.Equal("input.file: must have the form ^[a-z.]+$", Problem("""{"file": "a.csv\n"}"""));
        Assert.Equal("input.seed: fits none of the shapes it can have (input.seed: must be an integer, not a boolean)", Problem("""{"seed": true}"""));
        Assert.Equal("input.more: must be a boolean, not a number", Problem("""{"more": 1}"""));
    }

    [Fact]
    public void AReferenceThatLeadsToItselfIsSaidInsteadOfFollowed()
    {
        var tree = Json("""{"$defs": {"node": {"type": "object", "properties": {"next": {"$ref": "#/$defs/node"}}}}, "$ref": "#/$defs/node"}""");
        Assert.Null(ToolSchema.FindError(Json("""{"next": {"next": {}}}"""), tree));
        Assert.Equal("input.next.next: must be an object, not a number", ToolSchema.FindError(Json("""{"next": {"next": 1}}"""), tree));

        var endless = Json("""{"$defs": {"a": {"anyOf": [{"$ref": "#/$defs/b"}]}, "b": {"$ref": "#/$defs/a"}}, "$ref": "#/$defs/a"}""");
        Assert.Equal("The schema's #/$defs/a leads to itself.", Assert.Throws<ArgumentException>(() => ToolSchema.FindError(Json("1"), endless)).Message);
    }

    [Theory]
    [InlineData("""{"data": [1]}""", null)]
    [InlineData("""{"data": null}""", null)]
    [InlineData("{}", "input.data: is required")]
    [InlineData("""{"data": 1, "old": 1, "none": [1]}""", "input.old: isn't allowed; input.none[0]: isn't allowed")]
    public void ASchemaMayBeTrueOrFalse(string json, string? error)
    {
        var schema = Json("""{"type": "object", "required": ["data"], "properties": {"data": true, "old": false, "none": {"items": false}}}""");
        Assert.Empty(ToolSchema.FindUnchecked(schema));
        Assert.Equal(error, ToolSchema.FindError(Json(json), schema));
    }

    [Theory]
    [InlineData("^[$a]+$", "a$", true)]
    [InlineData(@"^a\$$", "a$", true)]
    [InlineData("b", "abc", true)]
    [InlineData("^b", "abc", false)]
    [InlineData("[]a$]", "a]", false)]
    [InlineData("^([]|a$)", "a", true)]
    [InlineData("^([]|a$)", "a\n", false)]
    [InlineData("^[^]$", "\n", true)]
    [InlineData("^[^]$", "ab", false)]
    [InlineData("^[a-z-[b]+$", "a-[", true)]
    public void APatternMeansWhatItMeansInABrowser(string pattern, string text, bool matches) => Assert.Equal(matches, SchemaCheck.Matches(pattern, text));

    [Fact]
    public void ASchemaKeepsItsForm()
    {
        Assert.Equal(
            """{"$schema":"https://json-schema.org/draft/2020-12/schema","type":"object","description":"One.","properties":{"at":{"type":["string","null"],"format":"date-time","description":"When."},"count":{"type":"integer","minimum":0}},"required":["count"],"additionalProperties":false}""",
            ToolSchema.Root(ToolSchema.Obj("One.", ToolSchema.Opt("at", ToolSchema.Timestamp("When.")), ToolSchema.Req("count", ToolSchema.Count()))).GetRawText());
        Assert.Throws<ArgumentException>(() => ToolSchema.OrNull(ToolSchema.OrNull(ToolSchema.Num())));
    }

    [Theory]
    [InlineData("""{"query": "much too long", "sort": "best", "limit": 900, "other": 1, "tags": []}""", null)]
    [InlineData("""{"query": "a", "sort": "best", "inside": null}""", null)]
    [InlineData("""{"query": 1, "sort": "best"}""", "$.query: must be a string, not a number")]
    [InlineData("""{"query": null, "sort": "best"}""", "$.query: must be a string, not null")]
    [InlineData("""{"sort": "x"}""", "$.query: is required; $.sort: must be one of newest, best")]
    public void OfAnAnswerOnlyTheStructureCounts(string json, string? problem) =>
        Assert.Equal(problem ?? "", string.Join("; ", SchemaCheck.Answer(Search, Json(json))));
}
