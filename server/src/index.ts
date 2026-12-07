import express from 'express';
import cors from 'cors';
import {mkdirSync} from 'node:fs';
import {dirname,resolve} from 'node:path';
import {randomUUID} from 'node:crypto';
import {networkInterfaces} from 'node:os';
import {rateLimit} from 'express-rate-limit';
import {WebSocketServer,WebSocket} from 'ws';
import Database from 'better-sqlite3';
import {z} from 'zod';
import {createGame,nextHand,applyAction,project,botAction,type GameState,type Action,type Seat} from '@twentynine/shared';

const databasePath=process.env.DATABASE_PATH??'./data/29.sqlite';
mkdirSync(dirname(databasePath),{recursive:true});
const app=express();
app.use(cors({origin:process.env.CLIENT_ORIGIN??true}));
app.use(express.json({limit:'32kb'}));
app.use('/api',rateLimit({windowMs:60_000,limit:120}));
const db=new Database(databasePath);
db.exec(`CREATE TABLE IF NOT EXISTS profiles(
 id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL DEFAULT '♠',
 coins INTEGER NOT NULL DEFAULT 500, gems INTEGER NOT NULL DEFAULT 20,
 streak INTEGER NOT NULL DEFAULT 0, level INTEGER NOT NULL DEFAULT 1,
 last_daily_claim_at INTEGER
)`);
try{db.exec('ALTER TABLE profiles ADD COLUMN last_daily_claim_at INTEGER')}catch{/* existing database already migrated */}
const profileSelect='SELECT id,name,avatar,coins,gems,streak,level,last_daily_claim_at FROM profiles WHERE id=?';
const claimDaily=db.transaction((id:string,now:number)=>{
 const row=db.prepare('SELECT streak,last_daily_claim_at FROM profiles WHERE id=?').get(id) as {streak:number;last_daily_claim_at:number|null}|undefined;
 if(!row)return {error:'profile_not_found' as const};
 const last=row.last_daily_claim_at;
 if(last!==null&&now-last<86_400_000)return {error:'already_claimed' as const,nextClaimAt:last+86_400_000};
 const streak=last!==null&&now-last<=172_800_000?row.streak%7+1:1;
 const reward=streak===7?500:100;
 db.prepare('UPDATE profiles SET coins=coins+?,streak=?,last_daily_claim_at=? WHERE id=?').run(reward,streak,now,id);
 return {reward,streak,nextClaimAt:now+86_400_000};
});
app.post('/api/guest',(_req,res)=>{const id=randomUUID();db.prepare('INSERT INTO profiles(id,name) VALUES(?,?)').run(id,'Guest');return res.json(db.prepare(profileSelect).get(id))});
app.get('/api/profile/:id',(req,res)=>{const row=db.prepare(profileSelect).get(req.params.id);if(!row)return res.status(404).json({error:'profile_not_found'});return res.json(row)});
app.patch('/api/profile/:id',(req,res)=>{const body=z.object({name:z.string().trim().min(1).max(18).optional(),avatar:z.string().min(1).max(4).optional()}).safeParse(req.body);if(!body.success)return res.status(400).json({error:'invalid_profile'});if(!db.prepare(profileSelect).get(req.params.id))return res.status(404).json({error:'profile_not_found'});if(body.data.name)db.prepare('UPDATE profiles SET name=? WHERE id=?').run(body.data.name,req.params.id);if(body.data.avatar)db.prepare('UPDATE profiles SET avatar=? WHERE id=?').run(body.data.avatar,req.params.id);return res.json(db.prepare(profileSelect).get(req.params.id))});
app.post('/api/daily/:id',(req,res)=>{const result=claimDaily(req.params.id,Date.now());if('error'in result)return res.status(result.error==='already_claimed'?429:404).json(result);return res.json(result)});
app.get('/api/leaderboard',(_req,res)=>res.json(db.prepare('SELECT id,name,avatar,level,coins FROM profiles ORDER BY level DESC,coins DESC LIMIT 50').all()));
app.get('/api/store',(_req,res)=>res.json([{sku:'coins-small',coins:500,price:'Demo offer'},{sku:'premium-pass',coins:0,price:'Preview'}]));
app.get('/api/achievements',(_req,res)=>res.json([{id:'first-hand',title:'First Deal',description:'Complete your first hand'}]));
app.post('/api/store/purchase',(_req,res)=>res.status(501).json({error:'mock_store_no_purchase'}));
const webRoot=resolve(process.cwd(),'../client/dist');
app.use(express.static(webRoot));
app.get('*',(_req,res)=>res.sendFile(resolve(webRoot,'index.html')));
const server=app.listen(Number(process.env.PORT??3001),process.env.HOST??'0.0.0.0',()=>console.log(`29 server listening on ${Number(process.env.PORT??3001)}`));
const wss=new WebSocketServer({server});
type PlayerType='HUMAN'|'BOT'|'VISITOR';
interface RoomSeatView {seat:Seat;playerType:PlayerType;name:string;avatar:string;coins:number|null;connected:boolean;away:boolean}
interface Room {state:GameState;sockets:Map<Seat,WebSocket>;visitors:Set<WebSocket>;types:PlayerType[];avatars:string[];profileIds:(string|null)[];away:Set<Seat>;timer:ReturnType<typeof setTimeout>|null;grace:Map<Seat,ReturnType<typeof setTimeout>>;turnDeadline:number|null;lastPersistedSeq:number}
interface PendingPublic {ws:WebSocket;name:string;avatar:string;profileId:string|null;bind:(roomId:string,seat:Seat)=>void}
const rooms=new Map<string,Room>();
app.get('/api/local-info',(_req,res)=>{const addresses=Object.values(networkInterfaces()).flatMap(items=>(items??[]).filter(item=>item.family==='IPv4'&&!item.internal).map(item=>item.address));res.json({host:process.env.HOST??'0.0.0.0',port:Number(process.env.PORT??3001),addresses,roomCodes:[...rooms.keys()]})});
const publicQueue:PendingPublic[]=[];
let publicQueueTimer:ReturnType<typeof setTimeout>|null=null;
const cardSchema=z.object({suit:z.enum(['♥','♦','♣','♠']),rank:z.enum(['A','K','Q','J','10','9','8','7'])});
const joinSchema=z.object({type:z.literal('JOIN'),mode:z.enum(['PRIVATE','PUBLIC','VISITOR']).default('PRIVATE'),room:z.string().trim().min(1).max(12).optional(),seat:z.number().int().min(0).max(3).optional(),name:z.string().trim().min(1).max(18).optional(),avatar:z.string().min(1).max(4).optional(),profileId:z.string().uuid().optional()});
const actionSchema=z.object({type:z.literal('ACTION'),action:z.discriminatedUnion('type',[z.object({type:z.literal('PASS')}),z.object({type:z.literal('ACCEPT')}),z.object({type:z.literal('COIN_WAR_OPEN'),amount:z.number().int().positive().max(5000)}),z.object({type:z.literal('COIN_WAR_MATCH')}),z.object({type:z.literal('COIN_WAR_RAISE'),amount:z.number().int().positive().max(5000)}),z.object({type:z.literal('COIN_WAR_FOLD')}),z.object({type:z.literal('BID'),amount:z.number().int().min(16).max(28)}),z.object({type:z.literal('PLAY'),card:cardSchema}),z.object({type:z.literal('TRUMP'),suit:z.enum(['♥','♦','♣','♠']),card:cardSchema}),z.object({type:z.enum(['DOUBLE','REDOUBLE','SINGLE','SHOW_TRUMP','SNEAK_TRUMP','PAIR'])})])});
function send(ws:WebSocket,message:unknown):void{if(ws.readyState===WebSocket.OPEN)ws.send(JSON.stringify(message))}
function newRoom():Room{return {state:createGame(),sockets:new Map(),visitors:new Set(),types:['BOT','BOT','BOT','BOT'],avatars:['🤖','🤖','🤖','🤖'],profileIds:[null,null,null,null],away:new Set(),timer:null,grace:new Map(),turnDeadline:null,lastPersistedSeq:0}}
function roomSeats(room:Room):RoomSeatView[]{return ([0,1,2,3] as Seat[]).map(seat=>({seat,playerType:room.types[seat]??'BOT',name:room.state.players[seat]!.name,avatar:room.avatars[seat]??'♠',coins:room.types[seat]==='HUMAN'?room.state.players[seat]!.coins:null,connected:room.sockets.has(seat),away:room.away.has(seat)}))}
function sendSeats(room:Room):void{const message={type:'PLAYER_SEATS',seats:roomSeats(room),turn:room.state.turn,turnDeadline:room.turnDeadline};for(const ws of room.sockets.values())send(ws,message);for(const ws of room.visitors)send(ws,message)}
function sendState(room:Room):void{for(const [seat,ws] of room.sockets)send(ws,{type:'STATE',state:project(room.state,seat)});for(const ws of room.visitors.values()){const visible=project(room.state,0);send(ws,{type:'STATE',state:{...visible,you:0,players:visible.players.map(player=>({...player,hand:null,coins:null}))}})}sendSeats(room)}
function persistCoins(room:Room):void{if(room.state.phase!=='HAND_COMPLETE'||room.lastPersistedSeq===room.state.seq)return;room.lastPersistedSeq=room.state.seq;const save=db.prepare('UPDATE profiles SET coins=? WHERE id=?');const tx=db.transaction(()=>{for(const seat of [0,1,2,3] as Seat[]){const id=room.profileIds[seat];if(id&&room.types[seat]==='HUMAN')save.run(room.state.players[seat]!.coins,id)}});tx()}
function broadcast(roomId:string,room:Room):void{persistCoins(room);sendState(room)}
function scheduleTurn(roomId:string,room:Room):void{if(room.timer)clearTimeout(room.timer);if(room.state.phase==='HAND_COMPLETE'||room.state.phase==='MATCH_COMPLETE'){room.turnDeadline=null;sendSeats(room);return}room.turnDeadline=Date.now()+20_000;sendSeats(room);room.timer=setTimeout(()=>{const seat=room.state.turn;for(const ws of room.sockets.values())send(ws,{type:'TURN_TIMEOUT',seat});const result=applyAction(room.state,seat,botAction(room.state,seat));if(!result.error){room.state=result.state;broadcast(roomId,room);driveBots(roomId,room)}},20_000)}
function driveBots(roomId:string,room:Room):void{if(room.timer){clearTimeout(room.timer);room.timer=null}let guard=0;while(guard++<40&&room.state.phase!=='HAND_COMPLETE'&&room.state.phase!=='MATCH_COMPLETE'&&room.types[room.state.turn]==='BOT'){const seat=room.state.turn;const result=applyAction(room.state,seat,botAction(room.state,seat));if(result.error){console.error('bot action rejected',result.error);break}room.state=result.state}broadcast(roomId,room);scheduleTurn(roomId,room)}
function hydrateSeat(room:Room,seat:Seat,name:string,avatar:string,profileId:string|null):void{room.types[seat]='HUMAN';room.avatars[seat]=avatar;room.profileIds[seat]=profileId;room.state.players[seat]!.bot=false;room.state.players[seat]!.name=name;if(profileId){const profile=db.prepare('SELECT coins FROM profiles WHERE id=?').get(profileId) as {coins:number}|undefined;if(profile)room.state.players[seat]!.coins=profile.coins}}
function roomCode():string{return Math.random().toString(36).slice(2,8).toUpperCase()}
function bindSeat(ws:WebSocket,seat:Seat,roomId:string,room:Room,name:string,avatar:string,profileId:string|null,setConnection:(id:string,s:Seat)=>void):void{setConnection(roomId,seat);room.sockets.set(seat,ws);room.away.delete(seat);const grace=room.grace.get(seat);if(grace){clearTimeout(grace);room.grace.delete(seat);for(const peer of room.sockets.values())send(peer,{type:'PlayerReconnected',seat})}hydrateSeat(room,seat,name,avatar,profileId);send(ws,{type:'JOIN_RESULT',ok:true,room:roomId,seat,state:project(room.state,seat),seats:roomSeats(room)});sendState(room);driveBots(roomId,room)}
function createPublicRoom(pending:PendingPublic[]):void{if(publicQueueTimer){clearTimeout(publicQueueTimer);publicQueueTimer=null}const entrants=pending.splice(0,4);if(!entrants.length)return;const room=newRoom();const id=roomCode();rooms.set(id,room);entrants.forEach((entry,index)=>bindSeat(entry.ws,index as Seat,id,room,entry.name,entry.avatar,entry.profileId,entry.bind));for(const entry of entrants)send(entry.ws,{type:'MATCH_FOUND',room:id});driveBots(id,room)}
function queuePublic(entry:PendingPublic):void{publicQueue.push(entry);send(entry.ws,{type:'QUEUE_WAIT',queued:publicQueue.length,fillBotsInSeconds:10});if(publicQueue.length>=4){createPublicRoom(publicQueue);return}if(!publicQueueTimer)publicQueueTimer=setTimeout(()=>createPublicRoom(publicQueue),10_000)}
function removeFromQueue(ws:WebSocket):void{const index=publicQueue.findIndex(entry=>entry.ws===ws);if(index>=0)publicQueue.splice(index,1);if(publicQueue.length===0&&publicQueueTimer){clearTimeout(publicQueueTimer);publicQueueTimer=null}}
wss.on('connection',ws=>{let roomId='';let seat:Seat=0;let joined=false;let visitor=false;let playerName='Guest';let playerAvatar='♠';let profileId:string|null=null;let lastActionAt=0;
 const bind=(id:string,nextSeat:Seat)=>{roomId=id;seat=nextSeat;joined=true;visitor=false};
 ws.on('message',raw=>{try{const decoded:unknown=JSON.parse(raw.toString());if(typeof decoded!=='object'||decoded===null)return;const type=(decoded as {type?:unknown}).type;
  if(type==='JOIN'){const parsed=joinSchema.safeParse(decoded);if(!parsed.success){send(ws,{type:'JOIN_RESULT',ok:false,error:'invalid_join'});return}playerName=parsed.data.name??'Guest';playerAvatar=parsed.data.avatar??'♠';profileId=parsed.data.profileId??null;if(profileId&&!db.prepare('SELECT id FROM profiles WHERE id=?').get(profileId)){send(ws,{type:'JOIN_RESULT',ok:false,error:'profile_not_found'});return}
   if(parsed.data.mode==='PUBLIC'){queuePublic({ws,name:playerName,avatar:playerAvatar,profileId,bind});return}
   if(parsed.data.mode==='VISITOR'){const id=parsed.data.room;if(!id){send(ws,{type:'JOIN_RESULT',ok:false,error:'room_required'});return}const room=rooms.get(id);if(!room){send(ws,{type:'JOIN_RESULT',ok:false,error:'room_not_found'});return}room.visitors.add(ws);roomId=id;visitor=true;joined=true;const visible=project(room.state,0);send(ws,{type:'JOIN_RESULT',ok:true,room:id,seat:null,playerType:'VISITOR',state:{...visible,players:visible.players.map(player=>({...player,hand:null,coins:null}))},seats:roomSeats(room)});sendSeats(room);return}
   roomId=parsed.data.room??roomCode();let room=rooms.get(roomId);if(!room){room=newRoom();rooms.set(roomId,room)}const asked=parsed.data.seat as Seat|undefined;const chosen=asked!==undefined&&!room.sockets.has(asked)?asked:([0,1,2,3] as Seat[]).find(candidate=>!room!.sockets.has(candidate)&&room!.types[candidate]==='BOT');if(chosen===undefined){send(ws,{type:'JOIN_RESULT',ok:false,error:'room_full'});return}bindSeat(ws,chosen,roomId,room,playerName,playerAvatar,profileId,bind);return}
   if(type==='SNAPSHOT_REQUEST'&&joined&&roomId){const room=rooms.get(roomId);if(room){const state=visitor?{...project(room.state,0),players:project(room.state,0).players.map(player=>({...player,hand:null,coins:null}))}:project(room.state,seat);send(ws,{type:'SNAPSHOT',snapshot:state})}return}
   if(type==='PING'){send(ws,{type:'PONG',at:Date.now()});return}
   if(type==='CHAT'){const parsed=z.object({type:z.literal('CHAT'),text:z.string().trim().min(1).max(240)}).safeParse(decoded);if(parsed.success&&roomId){const room=rooms.get(roomId);if(room){const message={type:'CHAT',seat,playerType:visitor?'VISITOR':room.types[seat],name:visitor?playerName:room.state.players[seat]!.name,text:parsed.data.text};for(const peer of room.sockets.values())send(peer,message);for(const peer of room.visitors)send(peer,message)}}return}
   if(type==='EMOJI'){const parsed=z.object({type:z.literal('EMOJI'),emoji:z.enum(['👏','😂','😮','😎','❤️','🔥'])}).safeParse(decoded);if(parsed.success&&roomId){const room=rooms.get(roomId);if(room){for(const peer of room.sockets.values())send(peer,{type:'EMOJI',seat,emoji:parsed.data.emoji});for(const peer of room.visitors)send(peer,{type:'EMOJI',seat,emoji:parsed.data.emoji})}}return}
   if(type==='NEXT_HAND'&&joined&&roomId&&!visitor){const room=rooms.get(roomId);if(room&&room.state.phase==='HAND_COMPLETE'){room.state=nextHand(room.state);broadcast(roomId,room);driveBots(roomId,room)}return}
   if(type==='NEW_MATCH'&&joined&&roomId&&!visitor){const room=rooms.get(roomId);if(room&&room.state.phase==='MATCH_COMPLETE'){const names=room.state.players.map(player=>player.name);room.state=createGame();for(const playerSeat of [0,1,2,3] as Seat[])if(room.types[playerSeat]==='HUMAN'){room.state.players[playerSeat]!.bot=false;room.state.players[playerSeat]!.name=names[playerSeat]!;const id=room.profileIds[playerSeat];if(id){const profile=db.prepare('SELECT coins FROM profiles WHERE id=?').get(id) as {coins:number}|undefined;if(profile)room.state.players[playerSeat]!.coins=profile.coins}}broadcast(roomId,room);driveBots(roomId,room)}return}
   if(type==='PLAYER_OUT'&&joined&&roomId&&!visitor){const room=rooms.get(roomId);if(!room||room.types[seat]!=='HUMAN')return;const result=applyAction(room.state,seat,{type:'PLAYER_OUT'});if(result.error){send(ws,{type:'ERROR',error:result.error});return}room.state=result.state;room.types[seat]='BOT';room.avatars[seat]='🤖';room.profileIds[seat]=null;room.sockets.delete(seat);send(ws,{type:'PLAYER_OUT_RESULT',seat,name:playerName});for(const peer of room.sockets.values())send(peer,{type:'PLAYER_OUT',seat,name:playerName,message:`${playerName} stepped out — Bot took over seat ${['South','West','North','East'][seat]}`});ws.close(1000,'player out');broadcast(roomId,room);driveBots(roomId,room);return}
   if(type==='ACTION'&&joined&&roomId&&!visitor){const now=Date.now();if(now-lastActionAt<35){send(ws,{type:'ERROR',error:'rate_limited'});return}lastActionAt=now;const parsed=actionSchema.safeParse(decoded);if(!parsed.success){send(ws,{type:'ERROR',error:'invalid_action'});return}const room=rooms.get(roomId);if(!room)return;const result=applyAction(room.state,seat,parsed.data.action as Action);if(result.error){send(ws,{type:'ERROR',error:result.error});return}room.state=result.state;broadcast(roomId,room);driveBots(roomId,room)}
  }catch{send(ws,{type:'ERROR',error:'invalid_json'})}});
 ws.on('close',()=>{removeFromQueue(ws);if(visitor){const room=rooms.get(roomId);room?.visitors.delete(ws);if(room)sendSeats(room);return}if(!joined)return;const room=rooms.get(roomId);if(!room||room.types[seat]==='BOT')return;room.sockets.delete(seat);room.away.add(seat);for(const peer of room.sockets.values())send(peer,{type:'PlayerTempDisconnected',seat,graceSeconds:60});for(const peer of room.visitors)send(peer,{type:'PlayerTempDisconnected',seat,graceSeconds:60});sendSeats(room);const timer=setTimeout(()=>{room.types[seat]='BOT';room.avatars[seat]='🤖';room.profileIds[seat]=null;room.state.players[seat]!.bot=true;room.away.delete(seat);room.grace.delete(seat);for(const peer of room.sockets.values())send(peer,{type:'PlayerAutoForfeited',seat});for(const peer of room.visitors)send(peer,{type:'PlayerAutoForfeited',seat});sendSeats(room);driveBots(roomId,room)},60_000);room.grace.set(seat,timer);scheduleTurn(roomId,room)});
});
process.on('SIGTERM',()=>{if(publicQueueTimer)clearTimeout(publicQueueTimer);for(const room of rooms.values()){if(room.timer)clearTimeout(room.timer);for(const timer of room.grace.values())clearTimeout(timer)}server.close(()=>process.exit(0))});
