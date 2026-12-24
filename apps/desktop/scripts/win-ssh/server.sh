set -e
export DEBIAN_FRONTEND=noninteractive
apt-get update -q >/dev/null
apt-get install -y -q openssh-server tmux git curl python3 >/dev/null
useradd -m -s /bin/bash tester
echo 'tester:right-pass-1' | chpasswd
mkdir -p /run/sshd /etc/ssh/sshd_config.d
rm -f /etc/ssh/sshd_config.d/*
echo 'PasswordAuthentication yes' > /etc/ssh/sshd_config.d/00-test.conf
ssh-keygen -A
sshd -t && echo "sshd ready"
