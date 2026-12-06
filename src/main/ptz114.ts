import {createHash} from 'node:crypto';
import {Store} from './store';
import {readFire,writeFire} from './settings112';

export type PhysicalPtz='auto'|'fixed'|'pending'|'verified';
// Exact fingerprints of the profile reviewed for this upgrade. New cameras use normal discovery.
const reviewed:Readonly<Record<string,PhysicalPtz>>=Object.freeze({
 "e4e3ad5224c3c0b005a724b48009038a102b2efe8a92ff4f438634ce92e4baa4": "pending",
 "66954d2d31a1af933bb11e890cff1c4f9d045f7846bdb64d1429617d972ec464": "fixed",
 "c2b4f598c3b56fec10fe2a18d4f9a57b1dde2398d5b019b26b264169e73fe932": "pending",
 "045296f532f29a34fc908c37a445a8c89d9899f68104fb9b76bfc08aac308e0e": "fixed",
 "2db71a3387a21eeaf1ef4a71153bbc85e7df5eaf5dbcc9554fd9c37b3d328901": "fixed",
 "0ec2f7d0cb373af6e6ec6debf7cca12662a17bbc641e632c1ac18121fe13943a": "fixed",
 "a99d4a2a1cfded9e918b1b965dd868d5c1a02423935c8c91da95e7f48eeb023e": "fixed",
 "65a0a0f86f96883bfa3397f862433bd01654cbb1757bed853ef73ee66b895a0b": "fixed",
 "1d7e6b5611cbbbc47940688c790feab1e8540b05e24d69a28d2bd3097ca2627e": "fixed",
 "bae113c9d9d87f1d35bda6f2b10e97ae3b14b9232b462a5353aca0c9f044e05d": "pending",
 "2ea93fc2b114a083cb185d60d6c62efff94f6ed7567271fa27b80bb0e9926a99": "fixed"
});
export function seedReviewedPtz(store:Store){
 if(readFire(store.db,'reviewedPtz114',false))return;
 const lookup=store.db.prepare('SELECT preferences FROM channel_controls WHERE channel_id=?');
 const save=store.db.prepare("INSERT INTO channel_controls(channel_id,preferences) VALUES(?,?) ON CONFLICT(channel_id) DO UPDATE SET preferences=excluded.preferences");
 store.db.exec('BEGIN IMMEDIATE');
 try{
  for(const camera of store.cameras()){
   const status=reviewed[createHash('sha256').update(camera.id).digest('hex')];
   if(!status)continue;
   const current=JSON.parse(String(lookup.get(camera.id)?.preferences||'{}'));
   if(!current.physical)save.run(camera.id,JSON.stringify({...current,physical:status}));
  }
  writeFire(store.db,'reviewedPtz114',true);
  store.db.exec('COMMIT');
 }catch(error){store.db.exec('ROLLBACK');throw error;}
}
