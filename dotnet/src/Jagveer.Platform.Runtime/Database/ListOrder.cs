using System.Buffers.Text;
using System.Linq.Expressions;
using System.Text.Json;
using Jagveer.Platform.Contracts;
using Jagveer.Platform.Contracts.Problems;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Query;

namespace Jagveer.Platform.Runtime.Database;

/// <summary>
/// The order of a list. Its cursor has the values of the last item shown, so that what is added, finished or removed
/// between two pages neither hides nor repeats another item. The last key tells any two items apart. A key is never null:
/// <c>x => x.DueAt ?? DateTimeOffset.MaxValue</c> puts what has none at the end.
/// </summary>
/// <example><code>
/// private static readonly ListOrder&lt;Story&gt; Newest = ListOrder&lt;Story&gt;.ByDescending(x => x.CreatedAt).ThenByDescending(x => x.Id);
/// var page = await Newest.PageAsync(db.Stories.Where(…), request.Cursor, request.Limit, ct);
/// </code></example>
public sealed class ListOrder<T>
{
    private const int Most = 100;
    private const int Usual = 50;

    private readonly IReadOnlyList<Key> _keys;

    private ListOrder(params IReadOnlyList<Key> keys) => _keys = keys;

    public static ListOrder<T> By<TKey>(Expression<Func<T, TKey>> key) where TKey : IComparable<TKey> => new(new Key<TKey>(key, false));

    public static ListOrder<T> ByDescending<TKey>(Expression<Func<T, TKey>> key) where TKey : IComparable<TKey> =>
        new(new Key<TKey>(key, true));

    public ListOrder<T> ThenBy<TKey>(Expression<Func<T, TKey>> key) where TKey : IComparable<TKey> =>
        new([.. _keys, new Key<TKey>(key, false)]);

    public ListOrder<T> ThenByDescending<TKey>(Expression<Func<T, TKey>> key) where TKey : IComparable<TKey> =>
        new([.. _keys, new Key<TKey>(key, true)]);

    /// <param name="rows">All that the person may see, in any order.</param>
    /// <param name="cursor">Of the page before this one. Null for the first page.</param>
    /// <param name="limit">How many the client asked for: 50 when it didn't say, and at most 100.</param>
    /// <exception cref="RuleException">400: the cursor isn't one of this list.</exception>
    public Task<ListPage<T>> PageAsync(IQueryable<T> rows, string? cursor, int? limit, CancellationToken ct) =>
        PageAsync(rows, x => x, cursor, limit, ct);

    /// <summary>The same, of <paramref name="view"/> alone: the database sends only what that needs, such as a list's items without their text.</summary>
    public async Task<ListPage<TView>> PageAsync<TView>(
        IQueryable<T> rows, Expression<Func<T, TView>> view, string? cursor, int? limit, CancellationToken ct)
    {
        if (!string.IsNullOrEmpty(cursor)) rows = rows.Where(After(cursor));
        foreach (var key in _keys) rows = key.Sort(rows, first: key == _keys[0]);
        var count = Math.Clamp(limit ?? Usual, 1, Most);
        var found = await rows.Take(count + 1).Select(WithKeys(view)).ToListAsync(ct);
        return new([.. found.Take(count).Select(row => row.View)],
            found.Count > count ? Base64Url.EncodeToString(JsonSerializer.SerializeToUtf8Bytes(found[count - 1].Keys)) : null);
    }

    private sealed record Row<TView>(TView View, object[] Keys);

    private Expression<Func<T, Row<TView>>> WithKeys<TView>(Expression<Func<T, TView>> view)
    {
        var item = view.Parameters[0];
        var keys = Expression.NewArrayInit(typeof(object), _keys.Select(key => Expression.Convert(key.Of(item), typeof(object))));
        return Expression.Lambda<Func<T, Row<TView>>>(Expression.New(typeof(Row<TView>).GetConstructors()[0], view.Body, keys), item);
    }

    /// <summary>Everything behind the cursor: equal in the first keys, and further in the next one.</summary>
    private Expression<Func<T, bool>> After(string cursor)
    {
        try
        {
            var values = JsonSerializer.Deserialize<JsonElement[]>(Base64Url.DecodeFromChars(cursor));
            if (values?.Length != _keys.Count) throw new FormatException();
            var item = Expression.Parameter(typeof(T));
            Expression after = Expression.Constant(false);
            foreach (var (key, value) in _keys.Zip(values).Reverse())
            {
                var (further, same) = key.Compare(item, value);
                after = Expression.OrElse(further, Expression.AndAlso(same, after));
            }
            return Expression.Lambda<Func<T, bool>>(after, item);
        }
        catch (Exception e) when (e is FormatException or JsonException)
        {
            throw new RuleException(400, "This cursor isn't valid for this list. Start again from the first page.");
        }
    }

    private abstract class Key
    {
        public abstract IQueryable<T> Sort(IQueryable<T> rows, bool first);

        public abstract Expression Of(ParameterExpression item);

        public abstract (Expression Further, Expression Same) Compare(ParameterExpression item, JsonElement value);
    }

    private sealed class Key<TKey>(Expression<Func<T, TKey>> key, bool descending) : Key where TKey : IComparable<TKey>
    {
        public override IQueryable<T> Sort(IQueryable<T> rows, bool first) => (first, descending) switch
        {
            (true, false) => rows.OrderBy(key),
            (true, true) => rows.OrderByDescending(key),
            (false, false) => ((IOrderedQueryable<T>)rows).ThenBy(key),
            (false, true) => ((IOrderedQueryable<T>)rows).ThenByDescending(key)
        };

        public override Expression Of(ParameterExpression item) => ReplacingExpressionVisitor.Replace(key.Parameters[0], item, key.Body);

        public override (Expression Further, Expression Same) Compare(ParameterExpression item, JsonElement value)
        {
            // Read from an object, the value is a parameter of the query and not a part of its text.
            var last = Expression.Property(Expression.Constant(new Last(Parse(value))), nameof(Last.Value));
            var here = Of(item);
            var compared = Expression.Call(here, typeof(TKey).GetMethod(nameof(IComparable<TKey>.CompareTo), [typeof(TKey)])!, last);
            var zero = Expression.Constant(0);
            return (descending ? Expression.LessThan(compared, zero) : Expression.GreaterThan(compared, zero),
                Expression.Equal(here, last));
        }

        /// <summary>A cursor comes back from a client: PostgreSQL takes only times in UTC, and no null character.</summary>
        private static TKey Parse(JsonElement value) => value.Deserialize<TKey>() switch
        {
            null => throw new FormatException(),
            string text when text.Contains('\0') => throw new FormatException(),
            DateTimeOffset at => (TKey)(object)at.ToUniversalTime(),
            DateTime { Kind: DateTimeKind.Local } at => (TKey)(object)at.ToUniversalTime(),
            DateTime at => (TKey)(object)DateTime.SpecifyKind(at, DateTimeKind.Utc),
            var parsed => parsed
        };

        private sealed record Last(TKey Value);
    }
}
