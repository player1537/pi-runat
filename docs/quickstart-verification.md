# Quickstart verification

End-to-end verification of the README quickstart against a real model (sahara
provider, `qwen3.6-35b-a3b`, Pi SDK 1.2.0 / CLI 1.0.3).

## Command

```bash
pi -e . --given 'Select a random number' --given 'Okay, I chose 14. Try to guess my number!' -p 'I think you chose 13, am I right?'
```

## Observed output

```
Nope, you're not right! I actually chose 14.
```

## How the output is produced

The extension registers a `context` handler that prepends the given messages to
the conversation before each LLM call. The `context` event fires before each
provider request with the conversation (without system messages), and its result
is used for that request only — the given messages never persist to the
transcript. Because the model sees the assistant message "Okay, I chose 14. Try
to guess my number!" in its history, it answers the `-p` prompt as if it had
already picked 14.

## Alternation errors

```bash
pi -e . --given 'Select a random number' -p 'What did you pick?'
```

Fails at startup: the `-p` prompt is a user message, so the message before it
must be an assistant message. An odd number of `--given` messages is rejected
with a clear error.

```bash
pi -e . --given 'a' --given-user-message 'b' -p 'c'
```

Fails at startup: `--given-user-message` at position 2 conflicts with the
assistant message inferred at that position.