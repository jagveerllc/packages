using System.Collections.Concurrent;
using System.Collections.Frozen;
using System.Collections.Immutable;
using System.Globalization;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;

namespace Jagveer.Platform.Runtime.Tools;

/// <summary>Checks JSON against a schema: what an assistant sends a tool, and what a model answers.</summary>
internal static class SchemaCheck
{
    /// <summary>Checked, or only there to be read.</summary>
    public static readonly FrozenSet<string> Known = FrozenSet.Create(
        "$schema", "$defs", "$ref", "title", "description", "default", "format", "type", "enum", "const", "anyOf",
        "properties", "required", "additionalProperties", "items", "minItems", "maxItems", "minLength", "maxLength", "pattern",
        "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum");

    private static readonly ConcurrentDictionary<string, Regex> Patterns = new(StringComparer.Ordinal);

    /// <summary>Every keyword counts.</summary>
    public static IEnumerable<string> Input(JsonElement schema, JsonElement value) => new Check(schema, Strict: true).Find(schema, value, "input");

    /// <summary>
    /// Only the structure counts. A property that isn't required may be null, as models with strict output send it. An answer that is
    /// too long isn't refused here, because it is paid for: the caller cuts it.
    /// </summary>
    public static IEnumerable<string> Answer(JsonElement schema, JsonElement value) => new Check(schema, Strict: false).Find(schema, value, "$");

    /// <summary>Every keyword in the schema.</summary>
    public static IEnumerable<string> Keywords(JsonElement schema)
    {
        if (schema.ValueKind != JsonValueKind.Object) yield break;
        foreach (var keyword in schema.EnumerateObject())
        {
            yield return keyword.Name;
            IEnumerable<JsonElement> inside = keyword.Name switch
            {
                "properties" or "$defs" => keyword.Value.EnumerateObject().Select(x => x.Value),
                "anyOf" => keyword.Value.EnumerateArray(),
                "items" or "additionalProperties" => [keyword.Value],
                _ => []
            };
            foreach (var nested in inside.SelectMany(Keywords)) yield return nested;
        }
    }

    private sealed record Check(JsonElement Root, bool Strict)
    {
        /// <param name="followed">The references that led here without going into the value.</param>
        public IEnumerable<string> Find(JsonElement schema, JsonElement value, string path, ImmutableList<string>? followed = null)
        {
            if (schema.ValueKind == JsonValueKind.False) return [$"{path}: isn't allowed"];
            if (schema.ValueKind != JsonValueKind.Object) return [];
            if (schema.TryGetProperty("type", out var type) && !Types(type).Any(name => Is(value, name)))
                return [$"{path}: must be {string.Join(" or ", Types(type).Select(Article))}, not {Article(NameOf(value))}"];
            return FindInside(schema, value, path, followed ?? []);
        }

        private IEnumerable<string> FindInside(JsonElement schema, JsonElement value, string path, ImmutableList<string> followed)
        {
            if (schema.TryGetProperty("$ref", out var reference))
            {
                var name = reference.GetString()!;
                if (followed.Contains(name)) throw new ArgumentException($"The schema's {name} leads to itself.");
                foreach (var problem in Find(Follow(name), value, path, followed.Add(name))) yield return problem;
            }
            if (schema.TryGetProperty("anyOf", out var shapes) && !shapes.EnumerateArray().Any(shape => !Find(shape, value, path, followed).Any()))
                yield return $"{path}: fits none of the shapes it can have ({shapes.EnumerateArray().SelectMany(shape => Find(shape, value, path, followed).Take(1)).First()})";
            if (schema.TryGetProperty("enum", out var allowed) && !allowed.EnumerateArray().Any(x => JsonElement.DeepEquals(x, value)))
                yield return $"{path}: must be one of {string.Join(", ", allowed.EnumerateArray().Where(x => x.ValueKind != JsonValueKind.Null))}";
            if (schema.TryGetProperty("const", out var constant) && !JsonElement.DeepEquals(constant, value))
                yield return $"{path}: must be {constant}";

            var problems = value.ValueKind switch
            {
                JsonValueKind.Object => FindInObject(schema, value, path),
                JsonValueKind.Array => FindInArray(schema, value, path),
                JsonValueKind.String when Strict => FindInText(schema, value.GetString()!, path),
                JsonValueKind.Number when Strict => FindInNumber(schema, value.GetDouble(), path),
                _ => []
            };
            foreach (var problem in problems) yield return problem;
        }

        private IEnumerable<string> FindInObject(JsonElement schema, JsonElement value, string path)
        {
            var properties = schema.TryGetProperty("properties", out var known) ? known : default;
            var required = schema.TryGetProperty("required", out var names) ? names.EnumerateArray().Select(x => x.GetString()!).ToHashSet() : [];
            foreach (var name in required.Where(name => !value.TryGetProperty(name, out _)))
            {
                var options = properties.ValueKind == JsonValueKind.Object && properties.TryGetProperty(name, out var missing)
                    && missing.ValueKind == JsonValueKind.Object && missing.TryGetProperty("enum", out var list)
                    ? $" ({string.Join(", ", list.EnumerateArray())})" : "";
                yield return $"{path}.{name}: is required{options}";
            }

            var others = schema.TryGetProperty("additionalProperties", out var additional) ? additional : default;
            foreach (var member in value.EnumerateObject())
            {
                var name = $"{path}.{(member.Name.Length <= 60 ? member.Name : member.Name[..60] + "…")}";
                if (properties.ValueKind == JsonValueKind.Object && properties.TryGetProperty(member.Name, out var its))
                {
                    if (!Strict && member.Value.ValueKind == JsonValueKind.Null && !required.Contains(member.Name)) continue;
                    foreach (var problem in Find(its, member.Value, name)) yield return problem;
                }
                else if (others.ValueKind == JsonValueKind.False)
                {
                    if (Strict) yield return $"{name}: is not a known property";
                }
                else foreach (var problem in Find(others, member.Value, name)) yield return problem;
            }
        }

        private IEnumerable<string> FindInArray(JsonElement schema, JsonElement value, string path)
        {
            var count = value.GetArrayLength();
            if (Strict && schema.TryGetProperty("minItems", out var min) && count < min.GetInt32()) yield return $"{path}: must have at least {min} items";
            if (Strict && schema.TryGetProperty("maxItems", out var max) && count > max.GetInt32()) yield return $"{path}: must have at most {max} items";
            if (!schema.TryGetProperty("items", out var items)) yield break;
            foreach (var (index, item) in value.EnumerateArray().Index())
                foreach (var problem in Find(items, item, $"{path}[{index}]")) yield return problem;
        }

        private static IEnumerable<string> FindInText(JsonElement schema, string text, string path)
        {
            // JSON Schema counts characters outside the basic plane once. They are only counted when it can matter.
            if (schema.TryGetProperty("minLength", out var min) && (text.Length < min.GetInt32() || text.Length < 2 * min.GetInt32() && Length(text) < min.GetInt32()))
                yield return min.GetInt32() == 1 ? $"{path}: must not be empty" : $"{path}: must have at least {min} characters";
            if (schema.TryGetProperty("maxLength", out var max) && text.Length > max.GetInt32() && Length(text) > max.GetInt32())
                yield return $"{path}: must have at most {max} characters";
            if (schema.TryGetProperty("format", out var format) && format.GetString() == "uuid" && !Guid.TryParseExact(text, "D", out _))
                yield return $"{path}: must be a UUID";
            if (format.ValueKind == JsonValueKind.String && format.GetString() == "date-time" &&
                (!Matches(@"^[0-9]{4}-[0-9]{2}-[0-9]{2}[Tt][0-9]{2}:[0-9]{2}:[0-9]{2}(\.[0-9]+)?([Zz]|[+-][0-9]{2}:[0-9]{2})\z", text)
                    || !DateTimeOffset.TryParse(text, CultureInfo.InvariantCulture, DateTimeStyles.None, out _)))
                yield return $"{path}: must be a date and time with an offset";
            if (schema.TryGetProperty("pattern", out var pattern) && !Matches(pattern.GetString()!, text))
                yield return $"{path}: must have the form {pattern}";
        }

        private static IEnumerable<string> FindInNumber(JsonElement schema, double number, string path)
        {
            if (!double.IsFinite(number))
            {
                yield return $"{path}: must be a finite number";
                yield break;
            }
            if (schema.TryGetProperty("minimum", out var min) && number < min.GetDouble()) yield return $"{path}: must be at least {min}";
            if (schema.TryGetProperty("maximum", out var max) && number > max.GetDouble()) yield return $"{path}: must be at most {max}";
            if (schema.TryGetProperty("exclusiveMinimum", out var above) && number <= above.GetDouble()) yield return $"{path}: must be more than {above}";
            if (schema.TryGetProperty("exclusiveMaximum", out var below) && number >= below.GetDouble()) yield return $"{path}: must be less than {below}";
        }

        private JsonElement Follow(string reference) =>
            reference.StartsWith("#/$defs/", StringComparison.Ordinal) && Root.TryGetProperty("$defs", out var all) &&
            all.TryGetProperty(reference["#/$defs/".Length..], out var found)
                ? found
                : throw new ArgumentException($"The schema has no {reference}.");
    }

    private static IEnumerable<string> Types(JsonElement type) =>
        type.ValueKind == JsonValueKind.Array ? type.EnumerateArray().Select(x => x.GetString()!) : [type.GetString()!];

    private static bool Is(JsonElement value, string type) => type switch
    {
        "integer" => value.ValueKind == JsonValueKind.Number && (value.TryGetInt64(out _) || value.TryGetDecimal(out var number) && decimal.IsInteger(number)),
        _ => NameOf(value) == type
    };

    private static string NameOf(JsonElement value) => value.ValueKind switch
    {
        JsonValueKind.True or JsonValueKind.False => "boolean",
        JsonValueKind.Undefined => "null",
        var kind => kind.ToString().ToLowerInvariant()
    };

    private static string Article(string type) => type switch
    {
        "null" => "null",
        "object" or "array" or "integer" => $"an {type}",
        _ => $"a {type}"
    };

    private static int Length(string text) => text.EnumerateRunes().Count();

    /// <summary>
    /// As a browser matches it: <c>$</c> is the end of the text, where .NET would also stop before a last line break, and a
    /// <c>]</c> always closes a set, where .NET takes a first one as a character.
    /// </summary>
    internal static bool Matches(string pattern, string text)
    {
        var regex = Patterns.GetOrAdd(pattern, p => new Regex(AsInBrowser(p), RegexOptions.ECMAScript, TimeSpan.FromMilliseconds(200)));
        try
        {
            return regex.IsMatch(text);
        }
        catch (RegexMatchTimeoutException)
        {
            return false;
        }
    }

    private static string AsInBrowser(string pattern)
    {
        var text = new StringBuilder(pattern.Length + 4);
        var inSet = false;
        for (var i = 0; i < pattern.Length;)
        {
            var (length, means) = pattern.AsSpan(i) switch
            {
                ['\\', _, ..] => (2, null),
                ['[', '^', ']', ..] when !inSet => (3, @"[\s\S]"),
                ['[', ']', ..] when !inSet => (2, "(?!)"),
                ['[', ..] when inSet => (1, @"\["),
                ['$', ..] when !inSet => (1, @"\z"),
                _ => (1, (string?)null)
            };
            text.Append(means ?? pattern.Substring(i, length));
            if (length == 1 && pattern[i] is '[' or ']') inSet = pattern[i] == '[';
            i += length;
        }
        return text.ToString();
    }
}
