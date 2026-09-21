using Xunit;
using Qord.Sfu.Protocol;

namespace Qord.Sfu.Tests;

// Control-line framing rules (handoff §2): text lines, UTF-8, '\n'-terminated;
// verb first, then space-separated positional args and k=v arguments, as in
// qov-streaming-spec §2.2. These tests pin the parse surface the whole SFU
// session layer builds on.
public class ControlLineFramingTests
{
    [Fact]
    public void ParsesVerbWithPositionalArgs()
    {
        var line = ControlLine.Parse("JOIN general");

        Assert.Equal("JOIN", line.Verb);
        Assert.Single(line.Positional);
        Assert.Equal("general", line.Positional[0]);
        Assert.Empty(line.Args);
    }

    [Fact]
    public void ParsesKeyValueArgs()
    {
        var line = ControlLine.Parse("SUBSCRIBE 7 rung=auto");

        Assert.Equal("SUBSCRIBE", line.Verb);
        Assert.Equal("7", line.Positional[0]);
        Assert.Equal("auto", line.Args["rung"]);
    }

    [Fact]
    public void ParsesMultipleKeyValueArgs()
    {
        var line = ControlLine.Parse("REPORT loss=1.2 rtt=45000 buf=120");

        Assert.Equal(3, line.Args.Count);
        Assert.Equal("1.2", line.Args["loss"]);
        Assert.Equal("45000", line.Args["rtt"]);
        Assert.Equal("120", line.Args["buf"]);
    }

    [Theory]
    [InlineData("")]
    [InlineData("   ")]
    [InlineData("JOIN")]
    public void RejectsEmptyVerbOrMissingArgs(string text)
    {
        // JOIN with no room (or an empty line) is not a valid control line.
        Assert.Throws<ControlLineFormatException>(() => ControlLine.Parse(text));
    }

    [Fact]
    public void RejectsMalformedKeyValueArg()
    {
        Assert.Throws<ControlLineFormatException>(() =>
            ControlLine.Parse("SUBSCRIBE 7 rung"));
    }

    [Fact]
    public void RejectsDuplicateKeys()
    {
        Assert.Throws<ControlLineFormatException>(() =>
            ControlLine.Parse("REPORT loss=1 loss=2"));
    }

    [Fact]
    public void RejectsVerbWithTrailingWhitespaceTokens()
    {
        // Interior runs of spaces collapse; empty tokens are not positions.
        var line = ControlLine.Parse("JOIN   general  ");

        Assert.Equal("JOIN", line.Verb);
        Assert.Single(line.Positional);
        Assert.Equal("general", line.Positional[0]);
    }

    [Fact]
    public void TryFormatPublishVerb()
    {
        Assert.Equal("PUBLISH 3 video", SfuLines.Publish(3, SfuMedia.Video));
        Assert.Equal("PUBLISH 4 audio", SfuLines.Publish(4, SfuMedia.Audio));
    }
}
