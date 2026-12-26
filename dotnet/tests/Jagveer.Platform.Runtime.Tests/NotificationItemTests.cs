using System.Text.Json;
using System.Text.Json.Nodes;
using Jagveer.Platform.Contracts.Notifications;

namespace Jagveer.Platform.Runtime.Tests;

/// <summary><c>contracts/notifications-v1.json</c> is what the browser's tests answer with.</summary>
public sealed class NotificationItemTests
{
    private static readonly JsonNode Example = JsonNode.Parse(File.ReadAllText(Path.Join(AppContext.BaseDirectory, "fixtures/notifications-v1.json")))!;

    [Fact]
    public void TheListIsWrittenAsTheBrowserReadsIt() => Same("list", new
    {
        Items = new NotificationItem[]
        {
            new(Guid.Parse("5c7a6c0e-8f0e-4b8f-9d49-0c5a4e1f7b21"), "Ada Lovelace mentioned you.", DateTimeOffset.Parse("2026-12-22T09:30Z"), null)
            {
                By = "Ada Lovelace", Quote = "@grace can you look at the engine?", Place = "Engines", Url = "/stories/7?reply=12#reply-12"
            },
            new(Guid.Parse("0b0f5a5e-3d5b-4a7e-8a2f-6f0b8f3d9c10"), "Your export is ready.", DateTimeOffset.Parse("2026-12-21T18:00Z"),
                DateTimeOffset.Parse("2026-12-21T18:05Z"))
        },
        NextCursor = "2026-12-21T18:00:00Z_0b0f5a5e"
    });

    [Fact]
    public void TheChoicesAreWrittenAsTheBrowserReadsThem() => Same("choices", new
    {
        Items = new NotificationChoice[]
        {
            new("like", "Likes", "everyone", [new("everyone", "From anyone"), new("off", "Off")]),
            new("conversation", "Conversations", "off", [new("everyone", "On"), new("off", "Off")]) { Hint = "Replies where you wrote before." }
        }
    });

    private static void Same(string name, object answer)
    {
        var written = JsonSerializer.SerializeToNode(answer, JsonSerializerOptions.Web);
        Assert.True(JsonNode.DeepEquals(Example[name], written), written!.ToJsonString());
    }
}
