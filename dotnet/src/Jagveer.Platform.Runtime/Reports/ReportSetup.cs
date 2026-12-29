using System.Security.Claims;
using FluentValidation;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.RateLimits;
using MediatR;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Reports;

public static class ReportSetup
{
    /// <summary>
    /// What people can report in the app. After <c>AddHandlers</c> and <c>AddAccounts</c>, in the process that answers people
    /// and in the one that runs <c>AddAccountsWorker</c>.
    /// </summary>
    public static IServiceCollection AddReports<TContent>(this IServiceCollection services) where TContent : class, IReportableContent =>
        services.AddScoped<IReportableContent, TContent>()
            .AddScoped<IValidator<SendReportCommand>, SendReportCommandValidator>()
            .AddScoped<IRequestHandler<SendReportCommand>, SendReportCommandHandler>();

    /// <summary>
    /// <c>POST /api/reports</c>, which <c>&lt;app-report-dialog&gt;</c> of <c>@jagveerllc/platform/accounts</c> calls. Only for
    /// people who are signed in, not for their API keys and assistants.
    /// </summary>
    public static void MapReports(this IEndpointRouteBuilder app)
    {
        app.MapPost("/api/reports", async (ReportRequest body, [Microsoft.AspNetCore.Mvc.FromHeader(Name = "Idempotency-Key")] Guid? requestId, ClaimsPrincipal user, IMediator mediator, CancellationToken ct) =>
        {
            await mediator.Send(new SendReportCommand(user.FindFirstValue("sub")!, body.Kind, body.Id, body.Category, body.Reason, requestId), ct);
            return Results.NoContent();
        }).RequireAuthorization().LimitSensitive().WithTags("Reports");
        if (app.ServiceProvider.GetService<SupportBridge>() is { Moderates: true } bridge)
            app.MapPost("/internal/support/v1/{instance}/verify-item",
                (HttpContext context, string instance) => ItemVerification.VerifyAsync(context, instance, bridge))
                .ExcludeFromDescription().LimitSensitive();
    }

    private sealed record ReportRequest(string? Kind, string? Id, string? Category, string? Reason);
}
