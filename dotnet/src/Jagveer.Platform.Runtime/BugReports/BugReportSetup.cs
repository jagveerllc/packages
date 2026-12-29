using System.Security.Claims;
using FluentValidation;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.RateLimits;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.BugReports;

internal static class BugReportSetup
{
    /// <summary>A megabyte is what nginx lets through unless it is told otherwise.</summary>
    private const int MaxRequest = 1_000_000;

    /// <summary><c>AddAccounts</c> calls it.</summary>
    public static IServiceCollection AddBugReports(this IServiceCollection services) => services
        .AddSingleton<BugReportAddress>()
        .AddScoped<IValidator<SendBugReportCommand>, SendBugReportCommandValidator>()
        .AddScoped<IRequestHandler<SendBugReportCommand>, SendBugReportCommandHandler>();

    /// <summary>
    /// <c>POST /api/bug-reports</c>, which "Report a bug" in the person's menu calls. Only for people who are signed in, not
    /// for their API keys and assistants. <c>MapConfig</c> calls it.
    /// </summary>
    public static void MapBugReports(this IEndpointRouteBuilder app, string version) =>
        app.MapPost("/api/bug-reports", async (BugReportRequest body, [FromHeader(Name = "Idempotency-Key")] Guid? requestId, HttpRequest request, ClaimsPrincipal user, [FromServices] IMediator mediator, CancellationToken ct) =>
        {
            await mediator.Send(new SendBugReportCommand(new BugReport(user.FindFirstValue("sub")!, body.Text?.Trim() ?? "", body.Path ?? "", version)
            {
                Browser = request.Headers.UserAgent.ToString(), Window = body.Window, Language = body.Language,
                Screenshot = body.Screenshot, Log = body.Log
            }, requestId), ct);
            return Results.NoContent();
        }).WithMetadata(new RequestSizeLimitAttribute(MaxRequest)).RequireAuthorization().LimitSensitive().WithTags("Bug reports");

    /// <param name="Screenshot">Base64 in JSON.</param>
    private sealed record BugReportRequest(string? Text, string? Path, string? Window, string? Language, byte[]? Screenshot, string? Log);
}

/// <summary>Sends what a person says is wrong with the app. Accounts emails it.</summary>
internal sealed record SendBugReportCommand(BugReport Report, Guid? RequestId = null) : IRequest;

internal sealed class SendBugReportCommandValidator : AbstractValidator<SendBugReportCommand>
{
    public SendBugReportCommandValidator() => RuleFor(c => c.Report).Custom((report, context) =>
    {
        if (report.FindError() is { } error) context.AddFailure(error);
    });
}

internal sealed class SendBugReportCommandHandler(BugReportClient accounts, Reports.SupportBridge? support = null) : IRequestHandler<SendBugReportCommand>
{
    public async Task Handle(SendBugReportCommand request, CancellationToken cancellationToken)
    {
        try
        {
            if (support != null) await support.BugAsync(request.Report, cancellationToken, request.RequestId);
            else await accounts.SendAsync(request.Report, cancellationToken);
        }
        catch (AccountsUnavailableException ex)
        {
            throw new ProblemException(ex.Code, ex.Status, ex.Title, "Your report can't be sent right now. Try again in a minute.", ex);
        }
    }
}
