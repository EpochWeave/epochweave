# @ew/composer/scenario-gen

Tests for a system that was just designed.

`compileScenarios` turns the examples in a blueprint into tests that can run. `generatedScenarios` adds the ones that follow from the
design: a record can be made with its required fields, each required field is really required, and every stage can be reached.

They run in memory before the set-up is applied. Workflows are not part of them.

`unproven`, `unmet`, `misplaced` and `stale` review the design itself: rules and amounts that no example shows, requirements that nothing does, rules
in a place where they cannot hold, and copies that do not follow. They stop nothing; the model and the people read them.
