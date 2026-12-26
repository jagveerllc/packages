namespace Jagveer.Platform.Contracts;

/// <summary>One page of a list, as every route answers it. <see cref="NextCursor"/> continues after it, and is null on the last.</summary>
public sealed record ListPage<T>(IReadOnlyList<T> Items, string? NextCursor)
{
    /// <summary>The same page as the app shows it.</summary>
    public ListPage<TView> Select<TView>(Func<T, TView> view) => new([.. Items.Select(view)], NextCursor);

    /// <summary>The same page, when making the views takes more reading.</summary>
    public ListPage<TView> With<TView>(IReadOnlyList<TView> views) => new(views, NextCursor);
}
