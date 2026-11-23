// W5-I review round 3: generated editing sessions, aftermove (lib_gapsessions.mjs). GAP_N sessions per layout (9).
import { sessions } from './lib_gapsessions.mjs';
export default (args) => sessions(args, 'aftermove', +(process.env.GAP_N || 9), +(process.env.GAP_SEED || 1));
