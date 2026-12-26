using System.Text.Json;
using System.Text.Json.Nodes;

namespace Jagveer.Platform.Runtime.Tools;

/// <summary>
/// Describes what a tool takes and answers, as JSON Schema 2020-12, and checks what an assistant sent against it. What the
/// schema says is what the tool enforces.
/// </summary>
public static class ToolSchema
{
    public const string Draft = "https://json-schema.org/draft/2020-12/schema";

    /// <summary>One property of an object. Make it with <see cref="Req"/> or <see cref="Opt"/>.</summary>
    public sealed record Property(string Name, JsonObject Schema, bool Required);

    public static Property Req(string name, JsonObject schema) => new(name, schema, Required: true);

    /// <summary>Left out and null mean the same: clients with strict structured output send null.</summary>
    public static Property Opt(string name, JsonObject schema) => new(name, OrNull(schema), Required: false);

    /// <summary>An object with these properties and no others.</summary>
    public static JsonObject Obj(params Property[] properties) => Obj(null, properties);

    public static JsonObject Obj(string? description, params Property[] properties)
    {
        var schema = new JsonObject { ["type"] = "object" };
        if (description is not null) schema["description"] = description;
        schema["properties"] = new JsonObject(properties.Select(p => KeyValuePair.Create(p.Name, (JsonNode?)p.Schema)));
        if (properties.Any(p => p.Required)) schema["required"] = Strings(properties.Where(p => p.Required).Select(p => p.Name));
        schema["additionalProperties"] = false;
        return schema;
    }

    /// <summary>An object with any properties.</summary>
    public static JsonObject AnyObj(string? description = null) => Create("object", description);

    public static JsonObject Str(string? description = null, int? maxLength = null, int? minLength = null) =>
        Create("string", description, ("minLength", minLength), ("maxLength", maxLength));

    /// <summary>A UUID.</summary>
    public static JsonObject Id(string? description = null) => Create("string", description, ("format", "uuid"));

    public static JsonObject Timestamp(string? description = null) => Create("string", description, ("format", "date-time"));

    public static JsonObject Int(int minimum, int maximum, string? description = null) =>
        Create("integer", description, ("minimum", minimum), ("maximum", maximum));

    public static JsonObject Count(string? description = null) => Create("integer", description, ("minimum", 0));

    public static JsonObject Num(string? description = null) => Create("number", description);

    public static JsonObject Bool(string? description = null) => Create("boolean", description);

    public static JsonObject OneOf(IEnumerable<string> values, string? description = null) =>
        Create("string", description, ("enum", Strings(values)));

    public static JsonObject List(JsonObject items, int? maxItems = null, string? description = null, int? minItems = null) =>
        Create("array", description, ("items", items), ("minItems", minItems), ("maxItems", maxItems));

    /// <summary>The schema, or null.</summary>
    public static JsonObject OrNull(JsonObject schema)
    {
        var copy = (JsonObject)schema.DeepClone();
        copy["type"] = copy["type"] is JsonValue type
            ? Strings([type.GetValue<string>(), "null"])
            : throw new ArgumentException("Only a schema with one type can be made nullable.", nameof(schema));
        (copy["enum"] as JsonArray)?.Add(null);
        return copy;
    }

    /// <summary>The whole schema of a tool's input or output. Build it once.</summary>
    public static JsonElement Root(JsonObject schema)
    {
        var root = new JsonObject { ["$schema"] = Draft };
        foreach (var (key, value) in schema) root[key] = value?.DeepClone();
        return JsonSerializer.SerializeToElement(root);
    }

    /// <summary>
    /// What is wrong with an input, for the assistant that sent it: <c>input.limit: must be at most 50</c>. At most three
    /// problems. Null when it fits. It never repeats a value.
    /// </summary>
    public static string? FindError(JsonElement value, JsonElement schema) =>
        string.Join("; ", SchemaCheck.Input(schema, value).Take(3)) is { Length: > 0 } problems ? problems : null;

    /// <summary>Keywords that <see cref="FindError"/> doesn't check. For a test of schemas that come from a file.</summary>
    public static IReadOnlySet<string> FindUnchecked(JsonElement schema) =>
        SchemaCheck.Keywords(schema).Where(keyword => !SchemaCheck.Known.Contains(keyword)).ToHashSet();

    private static JsonObject Create(string type, string? description, params (string Keyword, JsonNode? Value)[] rest)
    {
        var schema = new JsonObject { ["type"] = type };
        foreach (var (keyword, value) in rest)
            if (value is not null) schema[keyword] = value;
        if (description is not null) schema["description"] = description;
        return schema;
    }

    private static JsonArray Strings(IEnumerable<string> values) => new([.. values.Select(value => (JsonNode?)value)]);
}
