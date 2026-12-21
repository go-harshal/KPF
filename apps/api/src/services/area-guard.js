// PRD 8.3: a place cannot be deactivated while orders for it are pending. This replaces the stand-in guard (SEC-059) now that orders
// exist. An order is pending until it is COMPLETED, CANCELLED or REJECTED (a held, collected or stock-exception order still counts).
// An order carries its address, and the address carries all five places of its chain, so one check serves every level (state, district,
// taluka, village or city, PIN code) and does not depend on how many PIN codes lie below the place.
import { ObjectId } from 'mongodb';

const CLOSED = Object.freeze(['COMPLETED', 'CANCELLED', 'REJECTED']);
const KEY_OF = Object.freeze({
  STATE: 'stateId',
  DISTRICT: 'districtId',
  TALUKA: 'talukaId',
  VILLAGE_CITY: 'villageCityId',
  PIN_CODE: 'pinCodeId',
});
const CHUNK = 500;

export function createOrdersAreaGuard({ db }) {
  return Object.freeze({
    async hasPendingOrders({ level, nodeId }, { session } = {}) {
      const key = KEY_OF[level];
      if (!key || !ObjectId.isValid(nodeId)) throw new TypeError('area guard: level or node not valid');
      const node = new ObjectId(nodeId);
      const cursor = db.collection('orders').find({ status: { $nin: [...CLOSED] } }, { session, projection: { addressId: 1 } });
      let batch = [];
      const hit = async () => {
        const ids = [...new Set(batch.map((o) => String(o.addressId)))].map((x) => new ObjectId(x));
        batch = [];
        return (await db.collection('customerAddresses').countDocuments({ _id: { $in: ids }, [key]: node }, { session, limit: 1 })) > 0;
      };
      for await (const o of cursor) {
        batch.push(o);
        if (batch.length >= CHUNK && (await hit())) return true;
      }
      return batch.length > 0 ? hit() : false;
    },
  });
}
