namespace Qord.Sfu.Protocol;

/// <summary>Thrown when a control line violates the framing rules
/// (qov-streaming-spec §2.2, handoff §2).</summary>
public sealed class ControlLineFormatException(string message) : FormatException(message);

/// <summary>
/// One parsed control line: a verb, positional arguments, and k=v arguments.
/// Text, UTF-8, '\n'-terminated on the wire — the transport layer splits
/// lines; this type owns token grammar.
/// </summary>
public sealed class ControlLine
{
    private ControlLine(string verb, IReadOnlyList<string> positional,
        IReadOnlyDictionary<string, string> args)
    {
        Verb = verb;
        Positional = positional;
        Args = args;
    }

    public string Verb { get; }

    public IReadOnlyList<string> Positional { get; }

    public IReadOnlyDictionary<string, string> Args { get; }

    public static ControlLine Parse(string text)
    {
        var tokens = text.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        if (tokens.Length == 0)
            throw new ControlLineFormatException("empty control line");

        var verb = tokens[0];
        if (!IsVerbToken(verb))
            throw new ControlLineFormatException($"invalid verb token '{verb}'");

        var positional = new List<string>();
        var args = new Dictionary<string, string>(StringComparer.Ordinal);
        for (int i = 1; i < tokens.Length; i++)
        {
            var token = tokens[i];
            int eq = token.IndexOf('=');
            if (eq < 0)
            {
                positional.Add(token);
                continue;
            }

            // An EMPTY VALUE is legal wire data — the moderation tombstone
            // replay sends `text=` with the row's text cleared
            // (moderation-core_20260929). Empty keys and duplicates stay
            // malformed.
            var key = token[..eq];
            var value = token[(eq + 1)..];
            if (key.Length == 0)
                throw new ControlLineFormatException($"empty k=v key in '{token}'");
            if (!args.TryAdd(key, value))
                throw new ControlLineFormatException($"duplicate key '{key}'");
        }

        if (positional.Count == 0 && args.Count == 0)
        {
            // A bare verb ("BYE") is legal; per-verb argument requirements are
            // enforced by the typed parsers, not the generic grammar.
            return new ControlLine(verb, positional, args);
        }

        return new ControlLine(verb, positional, args);
    }

    private static bool IsVerbToken(string token)
    {
        foreach (var c in token)
        {
            if (!(c >= 'A' && c <= 'Z') && !(c >= '0' && c <= '9') && c != '_')
                return false;
        }
        return token.Length > 0;
    }
}
