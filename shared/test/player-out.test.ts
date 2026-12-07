import {describe,it,expect} from 'vitest';
import {createGame,applyAction,botAction,legalMoves,type Seat} from '../src/index';

describe('PLAYER_OUT',()=>{
 it('transfers an active human seat to bot control without requiring it to be the current turn',()=>{
  const state=createGame(29);const out=applyAction(state,0,{type:'PLAYER_OUT'});
  expect(out.error).toBeUndefined();expect(out.state.players[0]!.bot).toBe(true);
  expect(out.deltas.at(-1)?.type).toBe('PLAYER_OUT');expect(out.deltas.at(-1)?.payload.seat).toBe(0);
  expect(out.state.turn).toBe(state.turn);expect(out.state.phase).toBe(state.phase);
 });
 it('allows bot legal moves and continued hand progression after the player leaves',()=>{
  let state=createGame(42);state=applyAction(state,0,{type:'PLAYER_OUT'}).state;
  for(let i=0;i<100&&state.phase!=='HAND_COMPLETE';i++){
   const seat=state.turn as Seat;const moves=legalMoves(state,seat);
   const action=state.players[seat]!.bot?botAction(state,seat):moves[0]??botAction(state,seat);
   if(state.phase==='PLAYING')expect(moves.some(move=>move.type==='PLAY')||moves.some(move=>move.type==='SHOW_TRUMP')).toBe(true);
   const result=applyAction(state,seat,action);expect(result.error).toBeUndefined();state=result.state;
  }
  expect(state.phase).toBe('HAND_COMPLETE');
 });
});
