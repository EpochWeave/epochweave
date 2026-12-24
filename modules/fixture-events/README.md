# fixture-events

Test fixture: a partner module (no server code) that declares the event
`fixture-events.orderPlaced@1` and publishes it from its own workflow when an order is created.
Workspaces start workflows from it with a `moduleEvent` trigger.
