using System.Reflection;
using FluentValidation;
using Jagveer.Platform.Contracts.Problems;
using MediatR;
using Microsoft.Extensions.DependencyInjection;

namespace Jagveer.Platform.Runtime.Handlers;

public static class HandlerSetup
{
    /// <summary>The MediatR handlers and FluentValidation validators of an assembly. Validators run before the handler.</summary>
    public static IServiceCollection AddHandlers(this IServiceCollection services, Assembly assembly,
        Action<MediatRServiceConfiguration>? configure = null) =>
        services.AddValidatorsFromAssembly(assembly, includeInternalTypes: true).AddMediatR(config =>
        {
            config.RegisterServicesFromAssembly(assembly);
            config.AddOpenBehavior(typeof(ValidationBehavior<,>));
            configure?.Invoke(config);
        });

    /// <summary>Answers a failure of this rule with its own problem instead of 400 <c>invalid-request</c>.</summary>
    public static IRuleBuilderOptions<T, TProperty> WithProblem<T, TProperty>(
        this IRuleBuilderOptions<T, TProperty> rule, Func<ProblemException> problem) =>
        rule.WithState(_ => problem());
}

/// <summary>Checks the shape of a request only. What depends on the caller or on stored data belongs in the handler.</summary>
internal sealed class ValidationBehavior<TRequest, TResponse>(IEnumerable<IValidator<TRequest>> validators)
    : IPipelineBehavior<TRequest, TResponse> where TRequest : notnull
{
    public async Task<TResponse> Handle(TRequest request, RequestHandlerDelegate<TResponse> next, CancellationToken cancellationToken)
    {
        var failures = new List<FluentValidation.Results.ValidationFailure>();
        foreach (var validator in validators)
            failures.AddRange((await validator.ValidateAsync(request, cancellationToken)).Errors);
        if (failures.Count == 0) return await next(cancellationToken);
        throw failures[0].CustomState as ProblemException ?? (Exception)new ValidationException(failures);
    }
}
