# Remote host: make an instance Odin can use

Settings > Remote > Remote host lists only EC2 instances tagged `Odin = host`
in the AWS profile and region you pick (under Advanced). **Connect** does the
rest: it gives the instances SSM access, starts them, installs Claude, gh,
tmux and git, and from then on starts each new session on the one with the
most free memory. You never pick a host.

So a host needs only two things: an instance, and the tag. A machine you can
SSH into needs neither: see the next section.

You may not even need Connect: while no host is connected and GitHub is, Odin
looks at start and every 30 minutes for a running host one of your AWS
profiles can use, and connects to it by itself. It leaves **Run new sessions
on the host** off, so new sessions stay on your computer until you turn on
**Remote** for one or turn that switch on. It looks in the profile and region
under Advanced (every profile, and us-east-1, until you pick), and never opens
an AWS sign-in, starts a stopped host or changes the account's IAM for it.

## A machine over SSH, without AWS

Any Linux machine you can SSH into works: **Add a machine over SSH** in
Settings > Remote takes its address or its name in `~/.ssh/config`. Odin logs
in with your ssh-agent or an unprotected key in `~/.ssh`, looks at what you may
do there, and sets it up. `ProxyJump` and `ProxyCommand` are not followed.

A machine that refuses those keys but takes a password (most shared servers
at first) gets a password box in the row. Odin logs in with the password once,
appends your public key to `~/.ssh/authorized_keys` (`~/.ssh` 700, the file
600, no duplicate line) and goes on by key. The key is the ssh-agent's first,
else the key file's; with no key at all Odin makes one in its own folder
(`ssh/id_ed25519`) and offers it to every machine after yours. The password is
used for that one login and never saved or logged.

- **With passwordless sudo**, it gets the same setup as an AWS host. That
  changes the machine for everyone on it: missing packages are installed, all
  users' sessions together stop at 80% of memory, users see only their own
  processes (`hidepid=2`), and sshd drops clients that stop answering. Your
  sessions run as a Linux user of their own, which Odin logs in as with
  one-time keys. Its sshd must let that user in (`AllowUsers`, `AllowGroups`).
- **Without sudo**, only your own account changes: Claude, gh and Node 22 in
  your home, and Odin's service as a process of yours. The tokens Odin keeps
  there are files your account, and so your sessions, can read. An
  administrator has to install tmux, git, curl and python3 first; Settings
  shows the command. Tasks and automations with this computer away need sudo.

The first machine becomes the host. Others join its cluster, next to AWS hosts
if you have them. **Remove** on a machine's row takes it out again; what setup
changed on the machine stays.

## An instance you already have

Add the tag. Any Ubuntu or Amazon Linux instance works. It needs a way out to
the internet (or to the SSM endpoints), and no open port or SSH key.

```sh
aws --profile <profile> --region <region> ec2 create-tags \
  --resources <instance-id> --tags Key=Odin,Value=host
```

## A cluster of hosts

Every other instance tagged `Odin = host` in your host's AWS profile and
region joins its cluster by itself, with nothing to set up (Odin looks at
start, every 30 minutes and when you pick a host), set up as Use does, and each new session starts
on the host with the most free memory. Terminate an instance, or take its
`Odin` tag off, and it leaves the cluster; its sessions keep running.

So keep a host meant for one person out of the tag (or in another region or
account): everyone using that host's account and region sends sessions to it,
and Odin copies their tokens there.

## A new instance from the account's launch template

If the account has an `odin-host` launch template (tagged `Odin = host`), it
fixes the image, role, network and disk, and it tags the instance for you.
Name the instance after yourself:

```sh
aws --profile <profile> --region <region> ec2 run-instances \
  --launch-template LaunchTemplateName=odin-host,Version='$Default' \
  --tag-specifications 'ResourceType=instance,Tags=[{Key=Name,Value=odin-<you>}]'
```

Check that it is there and tagged:

```sh
aws --profile <profile> --region <region> ec2 describe-instances \
  --filters Name=tag:Odin,Values=host \
  --query 'Reservations[].Instances[].[InstanceId,State.Name,Tags[?Key==`Name`]|[0].Value]' \
  --output text
```

Then open Settings > Remote > Remote host, pick the same profile and region
under Advanced, and select **Connect**. The first setup takes a few minutes.

## It is not in the list

- The profile or region under Advanced is not the instance's. Once Odin finds
  profiles that can use the hosts in the region, the others are greyed out.
- The instance has no `Odin = host` tag (the first command above adds it).
- Your AWS sign-in has expired: `aws sso login --profile <profile>`.

## Who can use a host

Anyone whose AWS role has these on instances tagged `Odin = host`:

- `ssm:StartSession`, `ssm:SendCommand` (the `AWS-RunShellScript` document)
  and `ssm:GetCommandInvocation`
- `ec2-instance-connect:SendSSHPublicKey`

With them, Use and the first session set up that user's own Linux user on the
host. Nobody else has to do anything. A role without them gets a session that
stops and says to ask an administrator for them.

Odin offers to reboot a host that stopped taking logins (the board's Reboot,
Reboot host in Settings > Remote, R in a stuck session) only to a role that
also has `ec2:RebootInstances` on it. A reboot ends every user's sessions
there, so on a host people share, give that one to its administrators only.
Everyone else is told to ask an administrator.

Each Linux user belongs to the Odin user who set it up first: Odin writes its
ids (the GitHub login and the computer) to `~/.odin/owners` there. Another
Odin user whose name maps to the same Linux user is refused at setup and at
each phone server sync, so they never share a home, sessions or the phone's
board. The same person on a new Mac gets in through their GitHub login.

## VS Code on the host

A session on the host has **Open in VS Code on the host** in its card menu
(and in the Shell menu). Odin opens a local port that reaches the host's SSH
over SSM, with a login key that lasts minutes, the same way its own
connections do. It writes a `Host odin-<host>` entry for that port at the top
of `~/.ssh/config`, adds the Remote-SSH extension to VS Code when it is
missing and opens the session's folder there. Only the folder is the host's:
Remote-SSH already uses your VS Code settings, keybindings and theme, and Odin
adds the rest. It tells Remote-SSH the host runs Linux (so it doesn't ask) and
lists your local extensions in `remote.SSH.defaultExtensions`, so Remote-SSH
installs them on the host (both skipped when VS Code's settings file has
comments). When your shell is zsh, it installs zsh on the host, copies your
`~/.zshenv`, `~/.zprofile` and `~/.zshrc` to `~/.odin/mac-shell` there, and
makes VS Code's terminal on that host zsh with `ZDOTDIR` on those copies; the
host's own home files are untouched. Files your `.zshrc` sources by path (an
oh-my-zsh install, a theme) are not copied.
VS Code reaches the host only while Odin runs; `ssh odin-<host>` works from a
terminal too. Odin opens that port again when it starts, so a VS Code window
left on the host reconnects by itself, and when the AWS sign-in has expired a
connection opens Odin's approval page and goes on once it is approved.
