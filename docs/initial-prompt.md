# Initial Bootstrap Prompt

I want to build a software factory. I had already done a vibe coded prototype once in `/home/vortex/work/projects/seraph/factory`. But we will start again from scratch.

The following are design principles:

- the factory is given a speckit directory and its task is to implement and deliver the described feature or change end-to-end
- the factory implements a software development workflow by orchestrating Agents effectively to work through all phases of a software development cycle
- Agents hand over tasks between them - they can send messages to each other's sessions, or spawn a new Agent session if none is available to receive the message
- We use pi (https://docs.pi.dev/latest) as harness. Each Agent runs as a pi session.
- The factory prototype used a custom middleware implemented in Node.js, but we could try using something like pi-intercom (https://github.com/dataforxyz/agent-intercom-pi) to enable the Agents to exchange messages. Research suitability of this approach and possible alternatives first.
- Work is split into tasks (already done by speckit). Agents work on each task in a separate worktree. When the task is complete it is merged back to the main work branch of the factory (from where the work was started).
- While the Agents primarily talk to each other directly for handing off tasks, there should also be a "message board" (can be a simple file or a folder with markdown files) for each task that is in-flight. Think of this as something like the conversation on a pull request. The Agents use this to exchange important messages around the development process such as required review changes or missed acceptance criteria.
- Each Agent may choose to delegate work to one or more sub-agents. The sub-agents report only to the Agent that spawned them. The main Agent is still responsible for handing off the work to the next Agent in the chain when its own work is done.

Agents in the factory have different roles. The combination of Agents implements the software development cycle end to end. The Agents in the factory have the following roles:

- Supervisor - responsible for smooth operation of the factory. There is only 1 supervisor Agent in the factory.
- Implemetor - responsible for writing the code and tests and implementing the feature. There is only 1 implemetor active per task but many can run in parallel on separate tasks (so long as the tasks are independent)
- Reviewer - receives the implemetor's work and reviews it, passing back any findings to the implemetor for fixing or approving the changes. The maximum number of review cycles should be configurable. After the threshold if only minor findings are left, the reviewer should accept the feature. If major findings are left, the task is failed and the supervisor must be notified.
- Acceptor - while the reviewer reviews the code, the acceptor reviews the feature from an end user resp. product owner's perspective. It checks that the feature or change behaves as intended. To do this, it should perform actual end-to-end testing, including browser or emulator testing for UI changes. When it finds issues, it hands the work back to the implementor agent to address the issues. When it approves the work, it marks the task as completed, merges the changes to the main branch (not literal "main", but the branch where the factory was started from) and notifies the supervisor of task completion.

So the flow is Implemetor -> Reviewer -> Acceptor, with optional loops. And the supervisor watches over all other Agents.

There is always one Implementor, Reviewer and Acceptor Agent per task. They may be spawned on-demand, when the first message would be sent to them. Right now it is not intended that Agents communicate accross tasks, but we might add such as feature later, so Agents can exchange "tribal knowledge" e.g. how to resolve commonly encountered issues and such. However it would be preferrable to use common utilities for such things. For instance, Agents might choose to update the repositories AGENTS.md file to describe how to fix a certain issue. Other Agents will naturally inherit these instructions when branching their task worktree from the main branch.

Since the supervisor is the most important role in the factory, the following is a detailed description of its responsibilities:

Supervisor - the supervisor acts as the "foreman" and is responsible for delivering the feature end-to-end. However, the supervisor does no work of its own on the feature. It's responsibility is to ensure the factory is operating smoothly at all times. These are responsibilities of the supervisor:
- The supervisor checks which tasks are ready to be implemented (i.e. not blocked by other tasks) and assigns it to an Agent. It can spawn multiple Agents in parallel to work on separate tasks each, if enough tasks are available. Also, the maximum number of parallel tasks should be configurable.
- The supervisor is periodically woken up by a timer (by default every 5 minutes) and it checks the status of all Agents in the factory and the current state of the tasks. If an Agent is stuck (no message and no progress for more than 10 minutes) or an Agent session has crashed, the supervisor must inspect the Agent's log or crash error message, cancel the Agent and assign the Task to a fresh Agent, if necessary giving the new Agent instructions as to avoid the issue encountered by the failed Agent. Also, the supervisor checks whether all workable tasks are in flight (or the Agent limit is reached) and schedules new work if possible. As such, it ensure that the factory is always operating at optimal capacity and is never stuck until all tasks are fully completed.
- The supervisor ultimately receives a notification of finished work. It must verify that the development process was followed properly, i.e. the feature ran through all required phases and Agents and that all changes were merged at the end.
- The supervisor may also receive a notification of failed work (i.e. if the reviewer is unable to accept the work after exceeding the configured number of maximum review cycles). In that case it can choose to inspect the worktree, the received message and the transcripts of the involved Agents to investigate the cause for failure. It then takes corrective actions, e.g. sharpening the description or design of the task. It then either decides to abandon the worktree and start from scratch or continue the work. In any case it must dispatch a new set of Agents, not the ones that already failed the task.
- When a task is finished or failed, the supervisor is responsible for cleaning up any dangling resources, including Agent sessions.

The factory should offer tools so each Agent can perform its task efficiently. We will only provide tools that pertain to the operation of the factory, no development tools. For development the Agents are provided with the standard set of pi harness tools and any tools and skills available in the workspace. For factory operations we need to provide adequate tools, e.g. for the supervisor to check for running Agents, inspect Agent transcripts, check for idle or stuck Agents, for terminating and spawning a new Agent etc.

Other requirements for the factory:
- the Agents should be live-introspectable, i.e. I want to be able to watch what each Agent session is doing and what Agents are active
- for this purpose it should integrate well with T3 code so I can watch all the active pi sessions with T3 code
- the sessions should be properly named with e.g. "<task-id> - Implementor"
- the factory should also offer a simple web based dashboard where you can inspect the current state of tasks (whether a task was started resp. finished and which phase the task is in), a list of each active agent session, the number of active agents in each role and the number of active tasks, and a log of supervisor actions (i.e. when the supervisor starts a new task, aborts a stuck agents etc.)

We will build the factory itself with speckit - here in this workspace. You are the lead architect in charge of designing the factory and creating its specification. Research thoroughly and interview me on details, doubts and design choices. Identify where off the shelf components can be used and where a custom implementation is necessary. Give recommendations on the tech stack of the custom implementation based on the requirements.