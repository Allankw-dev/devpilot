#!/usr/bin/env bash
# Containers may use 169.254.0.0/16 for name lookups and nothing else. Cloud providers answer there
# with the machine's own details and, on Oracle, its boot disk. Oracle's firewall rules cover
# programs on the server but not containers, whose traffic is forwarded.
# Run by devpilot-firewall.service after Docker starts; safe to run again.
set -euo pipefail

iptables -N DEVPILOT 2>/dev/null || iptables -F DEVPILOT
iptables -A DEVPILOT -d 169.254.0.0/16 -p udp --dport 53 -j RETURN
iptables -A DEVPILOT -d 169.254.0.0/16 -p tcp --dport 53 -j RETURN
iptables -A DEVPILOT -d 169.254.0.0/16 -j REJECT
iptables -C DOCKER-USER -j DEVPILOT 2>/dev/null || iptables -I DOCKER-USER -j DEVPILOT
