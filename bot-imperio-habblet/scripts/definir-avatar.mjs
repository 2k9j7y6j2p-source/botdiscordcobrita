/** Define a foto de perfil do bot. Uso: node --env-file=.env scripts/definir-avatar.mjs assets/avatar-coroa-512.jpg */
import { readFileSync } from 'node:fs';
const file = process.argv[2];
const type = file.endsWith('.png') ? 'image/png' : 'image/jpeg';
const avatar = `data:${type};base64,${readFileSync(file).toString('base64')}`;
const res = await fetch('https://discord.com/api/v10/users/@me', {
  method: 'PATCH',
  headers: { authorization: `Bot ${process.env.DISCORD_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ avatar }),
});
const data = await res.json();
console.log(res.ok ? `Foto atualizada: ${data.username} (avatar ${data.avatar})` : `Erro ${res.status}: ${JSON.stringify(data)}`);
