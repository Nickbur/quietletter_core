# Security policy

Quietletter Core keeps what people leave for their families: encrypted secrets and files, the
recipients' addresses and the schedule that releases them. I read every report about it.

## Reporting a vulnerability

Report vulnerabilities **privately**, never in a public issue or pull request:

- preferred: GitHub's private vulnerability reporting, the **Report a vulnerability** button on
    this repository's **Security** tab;
- or email **support@burakov.net** with the subject "Quietletter security".

Include what you found, how to reproduce it and the commit you tested. A suggested fix in the
report helps; I write the fix myself.

The reports that matter most here: reading or changing switches without the owner token, opening
a release link that wasn't sent to you, firing a switch early or keeping one from firing, and
anything that weakens the encryption of stored items. Reports about the Quietletter apps and the
hosted service go through the same channels.

## What happens next

- I acknowledge your report within 7 days.
- I confirm the issue, fix it and publish the fix, and keep you informed along the way.
- Disclosure is coordinated: publish your findings only after the fix is out, or 90 days after
    your report, whichever comes first. If a fix needs longer, I'll ask you before that date and
    explain why.
- Testing and analysing this code for security research, including paid audits, is allowed by
    its license (GNU AGPL-3.0).

## Supported versions

Security fixes go to the `main` branch. An instance gets them when its operator pulls and
rebuilds, as described in
[Upgrading](https://docs.burakov.net/quietletter/running-your-instance#upgrading).

## Acknowledgements

Researchers who report a valid vulnerability are thanked here, with their consent and under the
name they choose.

_No reports yet._
