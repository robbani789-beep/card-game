import {describe,it,expect} from 'vitest';
import {generateRoomCode,normalizeRoomCode} from '../src/index';

describe('numeric room codes',()=>{
 it('generates six digits including leading zeroes',()=>{
  expect(generateRoomCode(new Set(),()=>0)).toBe('000000');
  const code=generateRoomCode(new Set(),()=>0.482915);
  expect(code).toMatch(/^\d{6}$/);
 });
 it('avoids active codes and normalizes surrounding whitespace',()=>{
  const taken=new Set(['482915']);let values=[0.482915,0.123456];
  expect(generateRoomCode(taken,()=>values.shift()!)).toBe('123456');
  expect(normalizeRoomCode(' 004829 ')).toBe('004829');
 });
});
