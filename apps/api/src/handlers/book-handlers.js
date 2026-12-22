// Cash, bank, expense and supplier statements (services/book-service.js). The engine has decided who may call: Super Admin only.
const actorOf = (user) => ({ id: user._id, role: user.managementRole, fullName: user.fullName });
const request = (req, user, ip) => ({
  actor: actorOf(user),
  body: req.body,
  idempotencyKey: req.get('Idempotency-Key'),
  ip,
  requestId: req.id,
});

export function createBookHandlers({ bookService }) {
  return {
    get_admin_books: { handle: async () => ({ status: 200, page: await bookService.list() }) },
    post_admin_books: { handle: ({ req, user, ip }) => bookService.create(request(req, user, ip)) },
    get_admin_books_id_statement: { handle: ({ req }) => bookService.statement({ id: req.params.id, query: req.query }) },
    post_admin_books_id_entries: {
      handle: ({ req, user, ip }) => bookService.addEntry({ id: req.params.id, ...request(req, user, ip) }),
    },
  };
}
