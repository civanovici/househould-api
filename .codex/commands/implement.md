Implement a `household-api` task from its approved plan.

Input: `<task-id>`

Workflow:
1. Use the `implementer` agent.
2. Read `.dev/tasks/<task-id>/plan.md`.
3. Make the task's failing tests pass.
4. Record major deviations in `.dev/tasks/<task-id>/deviations.md`.
5. Run the full suite before reporting completion.
