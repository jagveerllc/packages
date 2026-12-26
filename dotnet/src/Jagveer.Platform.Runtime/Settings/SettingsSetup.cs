using System.Security.Claims;
using System.Text.Json;
using FluentValidation;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Runtime.RateLimits;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Settings;

public static class SettingsSetup
{
    /// <summary>
    /// The routes behind <c>@jagveerllc/platform/preferences</c>, under <c>/api/settings</c>. The app declares its settings in the
    /// browser only, and has no table for them: Accounts keeps them. After <c>AddHandlers</c> and <c>AddAccounts</c>.
    /// </summary>
    public static IEndpointRouteBuilder MapSettings(this IEndpointRouteBuilder app)
    {
        var settings = app.MapGroup("/api/settings").RequireAuthorization().Limit("settings", 240).WithTags("Settings");
        settings.MapGet("", (ClaimsPrincipal user, IMediator mediator, CancellationToken ct) =>
            mediator.Send(new GetSettingsQuery(user.FindFirstValue("sub")!), ct));
        settings.MapPut("/{key}", async (string key, SettingValue body, ClaimsPrincipal user, IMediator mediator, CancellationToken ct) =>
        {
            await mediator.Send(new SetSettingCommand(user.FindFirstValue("sub")!, key, body.Value), ct);
            return Results.NoContent();
        });
        return app;
    }

    internal static IServiceCollection AddSettings(this IServiceCollection services) => services
        .AddScoped<IValidator<SetSettingCommand>, SetSettingCommandValidator>()
        .AddScoped<IRequestHandler<GetSettingsQuery, IReadOnlyDictionary<string, JsonElement>>, SettingsHandlers>()
        .AddScoped<IRequestHandler<SetSettingCommand>, SettingsHandlers>();
}

internal sealed record SettingValue(JsonElement Value);

/// <summary>What the person has decided, by its name: what is the same in every app, and what this app has.</summary>
public sealed record GetSettingsQuery(string Sub) : IRequest<IReadOnlyDictionary<string, JsonElement>>;

public sealed record SetSettingCommand(string Sub, string Key, JsonElement Value) : IRequest;

internal sealed class SetSettingCommandValidator : AbstractValidator<SetSettingCommand>
{
    public SetSettingCommandValidator() => RuleFor(c => c).Custom((command, context) =>
    {
        if (PersonSettings.FindError(command.Key, command.Value) is { } error) context.AddFailure(nameof(command.Value), error);
    });
}

internal sealed class SettingsHandlers(SettingsClient settings) :
    IRequestHandler<GetSettingsQuery, IReadOnlyDictionary<string, JsonElement>>, IRequestHandler<SetSettingCommand>
{
    public Task<IReadOnlyDictionary<string, JsonElement>> Handle(GetSettingsQuery request, CancellationToken cancellationToken) =>
        settings.ReadAsync(request.Sub, cancellationToken);

    public Task Handle(SetSettingCommand request, CancellationToken cancellationToken) =>
        settings.SetAsync(request.Sub, request.Key, request.Value, cancellationToken);
}
