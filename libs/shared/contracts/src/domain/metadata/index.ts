/**
 * The metadata model. Every customizable part of a workspace is a *component* with a stable id.
 * Components are contributed by layers (platform -> modules in dependency order -> tenant) and
 * resolved into one effective definition per id. See docs/adr/0004-layered-metadata.md.
 */
export * from './names';
export * from './objects';
export * from './views';
export * from './layouts';
export * from './models';
export * from './flows';
export * from './workflows';
export * from './reports';
export * from './samples';
export * from './documents';
export * from './components';
