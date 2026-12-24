#!/usr/bin/env bash
# One-time setup of Elimora on a fresh Ubuntu server. Run as a user with sudo:
#   curl -fsSL https://raw.githubusercontent.com/muhirwa23/elimora/elimora-app/deploy/install.sh | bash -s -- learn.example.rw
set -euo pipefail
DOMAIN="${1:-}"
if [ -z "$DOMAIN" ]; then
  read -rp "Web address for Elimora (e.g. learn.elimora.rw): " DOMAIN
fi
echo "==> Installing Docker and the firewall rules"
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sudo sh
fi
sudo usermod -aG docker "$USER" || true
if command -v ufw >/dev/null; then
  sudo ufw allow OpenSSH >/dev/null && sudo ufw allow 80 >/dev/null && sudo ufw allow 443 >/dev/null && sudo ufw --force enable >/dev/null
fi
echo "==> Getting the code"
if [ ! -d elimora ]; then git clone -b elimora-app https://github.com/muhirwa23/elimora.git; fi
cd elimora
if [ ! -f .env ]; then
  cp .env.example .env
  sed -i "s|^DOMAIN=.*|DOMAIN=${DOMAIN}|" .env
  sed -i "s|^POSTGRES_PASSWORD=.*|POSTGRES_PASSWORD=$(openssl rand -hex 24)|" .env
  sed -i "s|^APP_SECRET=.*|APP_SECRET=$(openssl rand -hex 32)|" .env
  chmod 600 .env
  echo "    Wrote .env (keep it safe; it holds the database password and the key that protects saved AI keys)."
fi
echo "==> Building and starting (first time takes a few minutes)"
sudo docker compose up -d --build
sudo docker compose ps
echo
echo "Done. Open https://${DOMAIN} and choose Get started > My school or university."
echo "If the page doesn't load yet, check that the domain's DNS A record points to this server's IP."
