using System.Text.Json;
using System.Text.Json.Nodes;

namespace Jagveer.Platform.Runtime.Ai;

/// <summary>One JSON Schema in the words that each provider accepts. What a provider can't hold the model to is left out.</summary>
internal static class AiSchemas
{
    /// <summary>
    /// With <c>propertyOrdering</c>, or Vertex orders the required properties first and the rest by name, and never goes back: a model that
    /// wrote <c>summary</c> could no longer write <c>answer</c>.
    /// </summary>
    public static JsonNode ForGoogle(JsonElement schema) => Adapt(schema, node =>
    {
        if (node["properties"] is JsonObject { Count: > 1 } properties) node["propertyOrdering"] ??= Names(properties);
    });

    /// <summary>Its strict mode wants every property in every object. One that isn't required may then be null.</summary>
    public static JsonNode ForOpenAI(JsonElement schema) => Adapt(schema, node =>
    {
        if (node["properties"] is not JsonObject properties) return;
        var required = (node["required"] as JsonArray)?.Select(name => name!.GetValue<string>()).ToHashSet() ?? [];
        foreach (var (name, property) in properties)
            if (!required.Contains(name) && property is JsonObject optional) AllowNull(optional);
        node["required"] = Names(properties);
        node["additionalProperties"] = false;
    });

    public static JsonNode ForAnthropic(JsonElement schema) => Adapt(schema, node =>
    {
        if (node["properties"] is JsonObject) node["additionalProperties"] = false;
    });

    private static JsonNode Adapt(JsonElement schema, Action<JsonObject> change)
    {
        var root = JsonNode.Parse(schema.GetRawText())!;
        Visit(root);
        return root;

        void Visit(JsonNode? node)
        {
            if (node is not JsonObject found) return;
            // The Gemini API refuses some of these, and servers that speak OpenAI's format differ in them.
            foreach (var keyword in new[] { "$schema", "minLength", "maxLength", "minItems", "maxItems" }) found.Remove(keyword);
            change(found);
            foreach (var keyword in new[] { "properties", "$defs" })
                foreach (var (_, inside) in found[keyword] as JsonObject ?? []) Visit(inside);
            foreach (var option in found["anyOf"] as JsonArray ?? []) Visit(option);
            Visit(found["items"]);
        }
    }

    private static void AllowNull(JsonObject property)
    {
        if (property["type"] is JsonValue type && type.GetValue<string>() is not "null" and var name) property["type"] = new JsonArray(name, "null");
        else if (property["type"] is JsonArray types && types.All(x => x!.GetValue<string>() != "null")) types.Add("null");
        if (property["enum"] is JsonArray values && values.All(x => x is not null)) values.Add(null);
        if (property["anyOf"] is JsonArray options && options.All(x => x!["type"] is not JsonValue one || one.GetValue<string>() != "null")) options.Add(Null());
        // What it refers to is shared, so the null goes beside it.
        if (property["$ref"] is not { } reference) return;
        property.Remove("$ref");
        property["anyOf"] = new JsonArray(new JsonObject { ["$ref"] = reference }, Null());

        static JsonObject Null() => new() { ["type"] = "null" };
    }

    private static JsonArray Names(JsonObject properties) => new([.. properties.Select(property => (JsonNode?)property.Key)]);
}
