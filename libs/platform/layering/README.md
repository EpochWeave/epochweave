# @ew/platform/layering

Works out what a workspace really looks like, from the layers it is made of: the platform, then each installed module, then what the
workspace changed itself. A higher layer wins, property by property.

- `resolveLayers` puts the layers together and says where each property came from. Some properties are locked and cannot be changed from
  above.
- Lists such as the fields of a form are joined element by element, so a client can move one field and still get a new one from the module.
- `mergeUpgrade` compares the old module, the new module and the client's changes when a module is upgraded, and reports where they
  disagree instead of choosing.

It only computes: no database, and the same input gives the same result. Decision:
[ADR 0004](../../../docs/adr/0004-layered-metadata.md).
