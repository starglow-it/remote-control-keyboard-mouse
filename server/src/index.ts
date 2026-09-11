import 'dotenv/config';
import { createRelay } from './relay';
const key = process.env.PAIRING_KEY;
if (!key || key.length < 16) throw Error('Set PAIRING_KEY to a random secret of at least 16 characters.');
const {server} = createRelay(key);
server.listen(Number(process.env.PORT || 8080),process.env.HOST || '127.0.0.1',()=>console.log('Remote Input v2 relay listening'));
