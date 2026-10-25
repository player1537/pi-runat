# given-messages Specification

## Purpose

Defines the `pi-given` package's core behavior: providing user and assistant messages to a one-off agent task by prepending them to the conversation before each LLM call.

## Requirements

### Requirement: `--given` flag

The package SHALL register a `--given` CLI flag that accepts a message string. The flag MAY be passed multiple times; each occurrence SHALL add one message to the conversation history that precedes the `-p` prompt. The package SHALL also register `--given-user-message` and `--given-assistant-message` CLI flags that accept a message string and explicitly type it as a user or assistant message.

#### Scenario: Single pair of flags adds user and assistant messages
- **WHEN** the user runs `pi --given 'Select a random number' --given 'Okay, I chose 14. Try to guess my number!' -p 'I think you chose 13, am I right?'` with the package loaded
- **THEN** the conversation seen by the model starts with a user message "Select a random number", followed by an assistant message "Okay, I chose 14. Try to guess my number!", followed by the prompt as the next user message

#### Scenario: Explicitly typed flags
- **WHEN** the user passes `--given-user-message 'a' --given-assistant-message 'b'`
- **THEN** the messages are added with the explicit types, which is equivalent to the shorthand form for readability in scripts

#### Scenario: Flag with no value
- **WHEN** a given-message flag is passed without a value
- **THEN** startup fails with a clear error stating that the flag requires a value

### Requirement: Strict alternation

Message types SHALL strictly alternate, starting with a user message. The `-p` prompt SHALL always be a user message, so the message before it must be an assistant message. An odd number of given messages SHALL be rejected at startup because the prompt would follow a user message.

#### Scenario: Even number of messages alternates
- **WHEN** four `--given` messages are passed
- **THEN** they resolve to user, assistant, user, assistant in order

#### Scenario: Odd number rejected
- **WHEN** a single `--given` message is passed
- **THEN** startup fails with a clear error stating that an even number of `--given` messages is required

#### Scenario: Forced type matching the alternation
- **WHEN** `--given-user-message` is passed at a user position or `--given-assistant-message` at an assistant position
- **THEN** the messages resolve without error

#### Scenario: Forced type conflicting with the alternation
- **WHEN** `--given-user-message` is passed at an assistant position (for example `--given 'a' --given-user-message 'b'`)
- **THEN** startup fails with a clear error naming the flag, its position, and the inferred type at that position

### Requirement: Context injection

When at least one given message is present, the package SHALL prepend the resolved messages to the conversation before each LLM call. The injected messages SHALL be used for the LLM request only and SHALL NOT persist to the session transcript.

#### Scenario: Messages precede the prompt
- **WHEN** the model is called with a prompt
- **THEN** the request context starts with the given messages followed by the existing conversation

#### Scenario: Injection is idempotent across calls
- **WHEN** the agent makes multiple LLM calls in one run
- **THEN** the given messages appear exactly once at the front of each request

### Requirement: No-op without flag

When no given-message flag is passed, the package SHALL register no handlers and inject nothing.

#### Scenario: Package loaded without the flag
- **WHEN** the package is loaded and no given-message flag is present
- **THEN** the session behaves as if the package were not loaded