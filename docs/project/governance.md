# Bluelearn governance

This page summarizes [Bluelearn’s published governance policy](https://github.com/bluelearn-org/bluelearn/blob/main/GOVERNANCE.md). It describes how the project makes decisions. It does not set branch protection rules for this fork.

## Who decides what?

**Repository governance** covers the code, infrastructure and direction of the project. Under the published policy, Bluelearn’s founder, Sebastian Rey, makes these decisions with the maintainers he invites.

**Content governance** covers educational guides. Repository access does not let a maintainer overrule a verifier or moderator on content. Verifiers and moderators do not automatically get commit access.

In the [Bluelearn Next preview](writing-guidelines.md#decide-what-becomes-public), an author can publish a community edition before verification. A verifier’s decision applies to that edition. This differs from the pre-publication review described in the upstream policy.

## Maintainers

Maintainers review code and have commit access. The [upstream CODEOWNERS file](https://github.com/bluelearn-org/bluelearn/blob/main/.github/CODEOWNERS) lists reviewers by path.

A prospective maintainer needs a record of sustained, high-quality contributions, alignment with the project’s principles, nomination by a maintainer and agreement among current maintainers. Maintainers can step down at any time. After 12 months of inactivity, they may move to emeritus status.

## How decisions are made

| Change | What the upstream policy requires |
| --- | --- |
| Routine fixes, refactoring, dependency updates and documentation | One maintainer approval on the pull request. |
| New dependencies, architecture, data model, authentication or changes affecting many users | Public discussion for at least 72 hours and two maintainer approvals. |
| Principles, governance, licensing, funding or the design of verification and moderation | A written proposal, at least two weeks for public comment and maintainer consensus. The founder retains a veto during the founder-led phase. |

For example, fixing a broken Publish button is a routine change. Changing who can publish without review affects content governance.

For a substantial change, [open a proposal before the pull request](https://github.com/bluelearn-org/bluelearn/blob/main/CONTRIBUTING.md#substantial-proposals-rfcs). The policy calls its default **lazy consensus**: after the required discussion period, a proposal stands if no maintainer objects. If you object, name the principle at stake, the risk or a concrete alternative. See the [pull request review rules](https://github.com/bluelearn-org/bluelearn/blob/main/CONTRIBUTING.md#review-process) for the approvals and checks required to merge code.

## Code of conduct enforcement

[Report misconduct privately](../../CODE_OF_CONDUCT.md#reporting). For a software vulnerability, use the [security reporting channels](../../SECURITY.md).

## Funding and finances

The policy prohibits paywalls and non-contextual advertising. It requires the project to disclose aggregate funding amounts and sources at least annually and to reject funding that conflicts with its principles. Funders and advertisers have no say in content, ranking, verification or moderation.
