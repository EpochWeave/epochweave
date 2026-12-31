# @ew/composer/matching

Finds out whether something the AI wants to add is already there.

`suggestMatches` compares each object of a blueprint with the objects of the workspace, by name and by the names of their fields, and
suggests using the existing one (only missing fields are added) or making a new one. It uses no AI, so the same input always gives the
same answer. The person decides.
