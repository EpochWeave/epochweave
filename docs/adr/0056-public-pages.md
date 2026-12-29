# 0056. Forms, and pages that anybody may open

Date: 2026-12-29. Status: accepted (WP-60, asked for by the owner), pending human review.

## Context

Clients want people outside to reach them: an enquiry, an application, a visit booked from a listing. Everything needed an
account. Opening any of it to strangers is the largest change to what the platform lets in, so what a page can do is kept small
and in one place.

## Decisions

1. **A form is a screen.** It asks for some fields of one object and makes one record (`screen.form`). Texts, numbers, dates and
   choices can be asked; links, people and files cannot, since they would show or take what is not the visitor's. It works inside
   the app like any screen.
2. **A form or an interface screen can be published**, by a person who may change the setup, never by the assistant. The page is
   kept as it was then: a later change to the screen, by whoever may edit screens, reaches nobody outside until it is published
   again. Closing it ends its address for good.
3. **Visitors get only what the page shows.** The server sends a form's questions, or the rows and taken times an interface
   draws, worked out on the server by the same code the app uses. No record, no field that is not matched, no rule about sending,
   no name of a member.
4. **Visitors can do only what the page is for** (`PublicAccess`): add the one object, add an order's lines, and change what the
   screen's own rules change. Each also needs the publisher to be allowed to, at that moment. When the publisher loses the right
   or leaves, the page closes. An access check made for a visitor anywhere else finds no rights at all.
5. **What visitors do is done by the page**, an agent of its publisher with an id of its own (`public:`), so history and
   notifications say "a public page" and not a member's name. A workflow that starts from it has the publisher's rights.
6. **Limits:** 5 sends a minute for each sender, 120 opens, and 300 sends an hour for each page, all settings of the server. A
   hidden box catches programs that fill in everything. The same answer sent twice is kept once.

## Consequences

- There is no check that a visitor is a person beyond those limits. A page that attracts abuse should be closed; a puzzle or a
  mail check would need a service of its own.
- The limits count addresses as the API sees them. The production proxy passes on the visitor's and drops one a visitor claims;
  another proxy must do the same.
- A page shows at most 500 records, and cannot be shown inside another site.
- Someone with the address can read all an interface shows. Matching a private field to it, or adding it to what is also shown,
  publishes that field.
- Files cannot be sent. Payments are not taken here.
