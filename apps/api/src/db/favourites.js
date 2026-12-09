// A customer's favourite products (PRD 8; contract: FavouriteResource). One row per customer and product.
const bson = (type, extra = {}) => ({ bsonType: type, ...extra });

export const FAVOURITES = 'favourites';

export const favouritesSpec = Object.freeze({
  name: FAVOURITES,
  validator: {
    $jsonSchema: {
      bsonType: 'object',
      required: ['customerUserId', 'productId', 'addedAt'],
      properties: { customerUserId: bson('objectId'), productId: bson('objectId'), addedAt: bson('date') },
    },
  },
  indexes: [
    // The unique key is what makes "add" idempotent under two simultaneous calls.
    { key: { customerUserId: 1, productId: 1 }, options: { name: 'uniq_customer_product', unique: true } },
    { key: { customerUserId: 1, addedAt: -1, _id: -1 }, options: { name: 'by_customer_newest' } },
  ],
});
