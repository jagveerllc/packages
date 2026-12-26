using System.Reflection;
using System.Runtime.CompilerServices;
using System.Text.Json;

namespace Jagveer.Platform.Tests;

public sealed class PublicApiTests
{
    private const BindingFlags Declared = BindingFlags.Public | BindingFlags.DeclaredOnly |
                                          BindingFlags.Static | BindingFlags.Instance;
    private readonly NullabilityInfoContext nullability = new();

    // Each suite references its namesake library. Runtime also covers the shared Contracts project.
    public static TheoryData<string> Libraries()
    {
        var library = typeof(PublicApiTests).Assembly.GetName().Name![..^".Tests".Length];
        var result = new TheoryData<string> { library };
        if (library == "Jagveer.Platform.Runtime") result.Add("Jagveer.Platform.Contracts");
        return result;
    }

    [Theory]
    [MemberData(nameof(Libraries))]
    public void PublicApiMatchesReviewedSnapshot(string library)
    {
        string file = library + ".txt";
        var lines = Assembly.Load(library).GetExportedTypes().OrderBy(t => t.FullName, StringComparer.Ordinal)
            .SelectMany(Surface).ToArray();
        Assert.NotEmpty(lines);
        var actual = Directory.CreateDirectory(Path.Combine(AppContext.BaseDirectory, "actual-api"));
        File.WriteAllText(Path.Combine(actual.FullName, file), string.Join('\n', lines) + "\n");
        Assert.Equal(File.ReadAllLines(Path.Combine(AppContext.BaseDirectory, "api", file)), lines);
    }

    private IEnumerable<string> Surface(Type t)
    {
        string kind = t.IsEnum ? "enum" : t.IsInterface ? "interface" : t.IsValueType ? "struct" :
            t.IsSealed && t.IsAbstract ? "static class" : t.IsAbstract ? "abstract class" :
            t.IsSealed ? "sealed class" : "class";
        var inherited = t.BaseType?.GetInterfaces() ?? [];
        var bases = t.GetInterfaces().Except(inherited).Select(i => Name(i)).Order(StringComparer.Ordinal).ToList();
        if (t.IsEnum) bases.Insert(0, Name(t.GetEnumUnderlyingType()));
        else if (t.IsClass && t.BaseType is { } parent && parent != typeof(object)) bases.Insert(0, Name(parent));
        yield return kind + " " + Name(t) + (bases.Count > 0 ? " : " + string.Join(", ", bases) : "") +
                     Constraints(t.GetGenericArguments());

        var members = t.GetMembers(Declared).Where(m => !m.IsDefined(typeof(CompilerGeneratedAttribute)));
        foreach (var line in members.Select(Signature).OfType<string>().Order(StringComparer.Ordinal))
            yield return "  " + line;
    }

    private string? Signature(MemberInfo member) => member switch
    {
        ConstructorInfo c => "new" + Parameters(c),
        PropertyInfo p => (p.IsDefined(typeof(RequiredMemberAttribute)) ? "required " : "") +
            (p.GetMethod?.IsStatic == true || p.SetMethod?.IsStatic == true ? "static " : "") +
            Name(p.PropertyType, nullability.Create(p)) + " " + p.Name + " { " +
            (p.GetMethod?.IsPublic == true ? "get; " : "") +
            (p.SetMethod?.IsPublic == true ? p.SetMethod.ReturnParameter.GetRequiredCustomModifiers()
                .Contains(typeof(IsExternalInit)) ? "init; " : "set; " : "") + "}",
        FieldInfo f when !f.IsSpecialName => (f.IsLiteral ? "const " : f.IsStatic ? "static " : "") +
            (f.IsInitOnly ? "readonly " : "") + Name(f.FieldType, nullability.Create(f)) + " " + f.Name +
            (f.IsLiteral ? " = " + JsonSerializer.Serialize(f.GetRawConstantValue()) : ""),
        EventInfo e => "event " + Name(e.EventHandlerType!, nullability.Create(e)) + " " + e.Name,
        MethodInfo m when !m.IsSpecialName || m.Name.StartsWith("op_", StringComparison.Ordinal) =>
            (m.IsStatic ? "static " : m.IsAbstract ? "abstract " : m.IsVirtual && !m.IsFinal ? "virtual " : "") +
            Name(m.ReturnType, nullability.Create(m.ReturnParameter)) + " " + m.Name +
            Arguments(m.GetGenericArguments()) + Parameters(m) + Constraints(m.GetGenericArguments()),
        _ => null
    };

    private string Parameters(MethodBase method) =>
        "(" + (method.IsDefined(typeof(ExtensionAttribute)) ? "this " : "") +
        string.Join(", ", method.GetParameters().Select(p =>
            (p.IsOut ? "out " : p.IsIn ? "in " : p.ParameterType.IsByRef ? "ref " :
             p.IsDefined(typeof(ParamArrayAttribute)) ? "params " : "") +
            Name(p.ParameterType, nullability.Create(p)) + " " + p.Name +
            (p.HasDefaultValue ? " = " + JsonSerializer.Serialize(p.DefaultValue) : ""))) + ")";

    private static string Name(Type type, NullabilityInfo? info = null)
    {
        if (type.IsByRef) type = type.GetElementType()!;
        if (Nullable.GetUnderlyingType(type) is { } underlying) return Name(underlying) + "?";
        var definition = type.IsGenericType ? type.GetGenericTypeDefinition() : type;
        string name = type.IsArray ? Name(type.GetElementType()!, info?.ElementType) + "[" +
            new string(',', type.GetArrayRank() - 1) + "]" : (definition.FullName ?? definition.Name).Split('`')[0]
            + Arguments(type.GetGenericArguments(), info);
        return name + (info?.ReadState == NullabilityState.Nullable ? "?" : "");
    }

    private static string Arguments(Type[] types, NullabilityInfo? info = null) =>
        types.Length == 0 ? "" : "<" + string.Join(", ", types.Select((t, i) =>
            Name(t, info?.GenericTypeArguments.ElementAtOrDefault(i)))) + ">";

    private static string Constraints(Type[] parameters)
    {
        var result = "";
        foreach (var p in parameters)
        {
            var constraints = p.GetGenericParameterConstraints().Select(t => Name(t)).ToList();
            var flags = p.GenericParameterAttributes;
            if (flags.HasFlag(GenericParameterAttributes.ReferenceTypeConstraint)) constraints.Insert(0, "class");
            if (flags.HasFlag(GenericParameterAttributes.DefaultConstructorConstraint)) constraints.Add("new()");
            if (constraints.Count > 0) result += $" where {p.Name} : " + string.Join(", ", constraints);
        }
        return result;
    }
}
