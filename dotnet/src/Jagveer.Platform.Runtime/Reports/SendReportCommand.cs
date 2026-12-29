using FluentValidation;
using Jagveer.Platform.Accounts.Client;
using Jagveer.Platform.Contracts.Accounts;
using Jagveer.Platform.Contracts.Problems;
using Jagveer.Platform.Runtime.Accounts;
using Jagveer.Platform.Runtime.Profiles;
using MediatR;

namespace Jagveer.Platform.Runtime.Reports;

/// <summary>Reports something the person sees. The app copies it, and Accounts has the queue and decides.</summary>
/// <param name="Reporter">The person's ID in Accounts.</param>
internal sealed record SendReportCommand(string Reporter, string? Kind, string? Id, string? Category, string? Reason, Guid? RequestId = null) : IRequest;

internal sealed class SendReportCommandValidator : AbstractValidator<SendReportCommand>
{
    public SendReportCommandValidator()
    {
        RuleFor(c => c.RequestId).Must(id => id != Guid.Empty).WithMessage("Use a nonempty request ID.");
        RuleFor(c => c.Kind).NotEmpty().MaximumLength(32);
        RuleFor(c => c.Id).NotEmpty().MaximumLength(64);
        RuleFor(c => c.Category).Must(ReportCategories.All.Contains).WithMessage("Choose what is wrong with it.");
        RuleFor(c => c.Reason).NotEmpty().When(c => c.Category == "other").WithMessage("Say what is wrong with it.");
        RuleFor(c => c.Reason).MaximumLength(1000).WithMessage("Keep it to 1,000 characters.");
    }
}

internal sealed class SendReportCommandHandler(IReportableContent content, ReportClient reports, ProfileReports? profiles = null,
    SupportBridge? support = null, AccountsTransport? transport = null)
    : IRequestHandler<SendReportCommand>
{
    private const int MaxTitle = 200;
    private const int MaxText = 10_000;
    private const int MaxContext = 2_000;
    private const int MaxImages = 4;
    private const int MaxImageBytes = 300 * 1024;

    public async Task Handle(SendReportCommand request, CancellationToken cancellationToken)
    {
        var item = await CopyAsync(request, cancellationToken) ?? throw new RuleException(404);
        var reason = string.IsNullOrWhiteSpace(request.Reason) ? null : request.Reason.Trim();
        try
        {
            var report = new Report(request.Reporter, request.Category!, reason, Fit(item)) { RequestId = request.RequestId };
            if (support != null && support.Handles(item.Kind))
                await support.ReportAsync(transport!, report, cancellationToken);
            else await reports.SendAsync(report, cancellationToken);
        }
        catch (AccountsUnavailableException ex)
        {
            throw new ProblemException(ex.Code, ex.Status, ex.Title, "Your report can't be sent right now. Try again in a minute.", ex);
        }
    }

    private Task<ReportedItem?> CopyAsync(SendReportCommand request, CancellationToken ct) =>
        profiles is not null && ProfileReports.Has(request.Kind!)
            ? profiles.CopyAsync(request.Kind!, request.Id!, request.Reporter, ct)
            : content.CopyAsync(request.Kind!, request.Id!, request.Reporter, ct);

    /// <summary>As much of the copy as Accounts takes: a long article must not be safe from reports.</summary>
    private static ReportedItem Fit(ReportedItem item) => item with
    {
        Title = Cut(item.Title, MaxTitle),
        Text = Cut(item.Text, MaxText),
        Context = Cut(item.Context, MaxContext),
        Images = [.. item.Images.Where(image => image.Data.Length <= MaxImageBytes).Take(MaxImages)]
    };

    /// <summary>Never between the two halves of a character.</summary>
    private static string? Cut(string? text, int max) =>
        text is null || text.Length <= max ? text : text[..(char.IsHighSurrogate(text[max - 1]) ? max - 1 : max)];
}
