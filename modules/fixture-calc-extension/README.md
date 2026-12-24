# fixture-calc-extension (test fixture, not a product module)

A partner-tier package with no code: it patches `fixture-calc`'s model element by element (a dated
parameter and a new formula for the `adjustments` extension point). Its tests drive the whole chain:
install from the registry, resolve layers, customize as a tenant, evaluate with the engine.
