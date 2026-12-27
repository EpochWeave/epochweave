# Delivering a system to a client

A short checklist from the first call to handover (ADR 0043). Each step names where it happens.
Anything marked _later_ arrives with a Phase 1 package and is not there yet.

## Once, before the first client

- [ ] In the console, keep **Sign-up** off: Platform > Switches > Sign-up > Turn off. You can still
      make workspaces, and invited people can still join.
- [ ] Read the go-live list (`docs/operations/launch-criteria.md`) and decide on its open risks,
      WP-36 among them, before real client data goes in.

## First call

- [ ] Write down the process in the client's words: what they keep records of, the steps each
      record goes through, who does what, the documents they send, and where money comes in.
- [ ] Note what they use now (Excel, WhatsApp, paper), and ask for a few real examples to copy the
      shape of (not to load as data).
- [ ] Agree a demo date, no more than three days out.

## Build

- [ ] Make the client's workspace: your workspace menu > **New workspace**, named after the
      client's business. You are its owner.
- [ ] Set country, currency (KES) and time zone in the setup steps, or skip them and use the
      checklist on the start page later.
- [ ] Build objects, fields and stages in the **Builder**, or start with **Build with AI** and
      adjust. Use a module from your library when one fits.
- [ ] Once the workspace holds anything worth keeping, try bigger changes in a sandbox first:
      Settings > Sandboxes > New sandbox, change it, then **Promote**.
- [ ] Where the client works with photos or signed papers, add a **Photos** or **Files** field in the
      Builder. On a phone, a photo field offers the camera.
- [ ] Add what is worked out rather than typed: **Builder** > an object > **New calculated field**, such as
      a line's total, a document's total from its lines, or what a customer still owes. Try it on a
      record before saving; existing records follow in the background.
- [ ] Fill in the business's name, address, tax number, logo and colour in Settings > General and Branding.
      Every document prints them.
- [ ] Add the papers the client hands out: **Builder** > an object > **New document**. It starts from the
      object's fields; try it on a record with **Preview**. To send one by email, attach it in a
      workflow's email step.
- [ ] Load demo records: Settings > Sample data > **Load sample data**. A module brings its own; for
      the workspace's own objects, add a sample to its setup ([modules.md](../modules.md)). Loading
      sends nothing to anyone.

## Demo

- [ ] Show it on a phone. Open the client's own screens on yours beforehand, as they will see them.
- [ ] Before each showing, put the demo records back: Settings > Sample data > **Reset**.
- [ ] Note every change the client asks for; make them before handover.
- [ ] Take the deposit (your own invoice; nothing in EpochWeave takes payments yet).

## Handover

- [ ] Remove the demo records: Settings > Sample data > **Remove**. Records people entered stay; if one
      of them uses a demo record, you are asked what to do. The notice on every page goes away.
- [ ] Invite each person: Settings > Members > **Invite someone**, with the role **Client**. A Client
      uses the system (records, approvals, dashboards) and never sees the Builder, modules,
      connections, AI or workspace settings. Give **Admin** only to someone who should change the
      setup themselves.
- [ ] Send each person their link yourself (email or WhatsApp). A link works once, only for the
      address it was made for, and for 7 days. They open it, choose a name and password, and are
      in; they get no workspace of their own.
- [ ] Decide who owns the workspace. While you support it, stay owner. If the client should own
      it, make their lead an owner in Settings > Members; you can stay as an admin.
- [ ] Give the client a copy of their data: Settings > Data and deletion > **Export data** (owners
      only). Do the same whenever they ask.
- [ ] Tell them how to reach you for support, and how to reset a forgotten password (the sign-in
      page's "Forgot your password?").
