# Agent Harness

For this assessment, you are required to build an **Agent Harness** for an operations assistant. The goal is to evaluate your ability to design and manage agent execution, tool calling, state, failures, and safety controls.

The agent may use the following mock tools:

- `search_knowledge_base`(query): Search internal documentation
- `get_service_status`(service_name): Retrieve the current status of service
- `create_incident`(title, description, severity): Create an incident in an external system

## Evaluation Criteria

- Agent-loop and state-management design
- Tool integration and validation
- Error handling and safety controls
- Code quality, observability, and testing

## Your Task:

Build an Agent Harness that:

- Accept a user objective through an API or CLI.
- Support an LLM–tool execution loop.
- Validate tool inputs and outputs.
- Maintain agent state and execution history.
- Handle tool errors, timeouts, retries, and malformed LLM responses.
- Prevent infinite loops using step or time limits.
- Require user approval before calling `create_incident`.
- Produce logs or traces for each execution.
- Include tests for important success and failure cases.

## Output Requirements

1. A working Agent Harness implementation
2. Mock implementations of three tools
3. Tests covering successful execution, tool failure, approval, and execution limits
4. Clear instructions to run and test the project

## Submission:

You need to submit the following items:

- Documentation (short report or slide): Show your approach to implement this tool (database design, technology stack, etc.), include a postman collection, list environment variables (if needed), describe limitations of this tool and propose the future improvements.
- Code: You can submit your code via GitHub repository link.
- Mock Dataset: public Google Drive or OneDrive link.
