#!/usr/bin/env bash
# Instala a ponte do Controle num Linux com systemd (Raspberry Pi OS, Ubuntu,
# Debian...) e deixa ela ligando sozinha junto com o aparelho.
#
# Uso, de dentro da pasta do Controle:
#   bash deploy/instalar-linux.sh
#
# Pode rodar de novo quando quiser (por exemplo, depois de atualizar o código):
# ele só refaz o que precisa.
set -euo pipefail

PASTA="$(cd "$(dirname "$0")/.." && pwd)"
cd "$PASTA"

passo() { printf '\n\033[1;35m==> %s\033[0m\n' "$*"; }

# 1. Node.js 20 ou mais novo. O apt do Raspberry Pi OS costuma trazer um mais
#    velho, então, se precisar, instala pelo repositório oficial (NodeSource).
versao_node() { node -e 'console.log(process.versions.node.split(".")[0])' 2>/dev/null || echo 0; }
if [ "$(versao_node)" -lt 20 ]; then
  passo "Instalando o Node.js 22 (vai pedir a sua senha)"
  if ! command -v curl >/dev/null; then sudo apt-get update && sudo apt-get install -y curl; fi
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
echo "Node $(node -v)"

# 2. Dependências da ponte.
passo "Instalando as dependências"
npm install --omit=dev --no-audit --no-fund

# 3. adb, só para projetor ou TV box Android. Sem ele o resto funciona.
if ! command -v adb >/dev/null && [ ! -x "$HOME/.local/share/controle/platform-tools/adb" ]; then
  passo "Instalando o adb (para projetor/TV box Android)"
  sudo apt-get install -y adb || echo "Sem adb: projetor e TV box Android ficam de fora; o resto funciona."
fi

# 4. Serviço que liga sozinho, mesmo antes de alguém fazer login.
passo "Criando o serviço que liga junto com o aparelho"
mkdir -p "$HOME/.config/systemd/user"
sed "s#^WorkingDirectory=.*#WorkingDirectory=$PASTA#; s#^ExecStart=.*#ExecStart=$(command -v node) src/server.mjs#" \
  deploy/controle.service > "$HOME/.config/systemd/user/controle.service"
systemctl --user daemon-reload
systemctl --user enable controle >/dev/null
systemctl --user restart controle
sudo loginctl enable-linger "$USER"

sleep 2
IP="$(hostname -I 2>/dev/null | awk '{print $1}')"
passo "Pronto!"
echo "No celular, no mesmo Wi-Fi, abra:"
echo "   controle.local:8787"
[ -n "$IP" ] && echo "   (ou $IP:8787)"
echo "Na primeira vez a página ensina a instalar o certificado. Depois, para o código:"
echo "   npm run parear"
echo
echo "Ver o que está acontecendo:  journalctl --user -u controle -f"
echo "Reiniciar depois de atualizar: systemctl --user restart controle"
