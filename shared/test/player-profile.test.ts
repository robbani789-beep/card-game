import {describe,it,expect} from 'vitest';
import {createGame,project} from '../src/index';

describe('player photo projection',()=>{
 it('includes a player portrait in each seat projection without changing hand privacy',()=>{
  const game=createGame(71);game.players[0]!.photo='data:image/png;base64,AAAA';
  const projection=project(game,1);
  expect(projection.players[0]!.photo).toBe('data:image/png;base64,AAAA');
  expect(projection.players[0]!.hand).toBeNull();
  expect(projection.players[1]!.hand).not.toBeNull();
 });
});
