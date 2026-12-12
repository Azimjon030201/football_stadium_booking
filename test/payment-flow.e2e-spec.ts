import {
  cleanup, createBooking, createE2eApp, createFixture, E2eCtx, Fixture,
  initiatePayment, postWebhook, registerAndLogin, TestUser, webhookFor,
} from './helpers/e2e';

describe('Payment flow (e2e): bron -> initiate -> webhook -> CONFIRMED', () => {
  let ctx: E2eCtx;
  let fx: Fixture;
  let user: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    ctx = await createE2eApp();
    fx = await createFixture(ctx.prisma, 'flow');
    user = await registerAndLogin(ctx.http, 'flow-user');
    other = await registerAndLogin(ctx.http, 'flow-other');
  });

  afterAll(async () => {
    await cleanup(ctx.prisma, fx, [user, other]);
    await ctx.app.close();
  });

  it('to\'liq oqim: initiate -> GET payment -> SUCCESS webhook -> booking CONFIRMED', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 10);
    expect(booking.status).toBe('PENDING');

    const pay = await initiatePayment(ctx.http, user, booking.id);
    expect(pay.status).toBe('PENDING');
    expect(pay.bookingId).toBe(booking.id);
    expect(Number(pay.amount)).toBe(Number(booking.price));
    expect(pay.idempotencyKey).toBeTruthy();
    expect((await ctx.prisma.booking.findUnique({ where: { id: booking.id } }))!.status).toBe('PAYMENT_PENDING');

    const got = await ctx.http.get(`/api/payments/${pay.id}`).set('Authorization', `Bearer ${user.token}`);
    expect(got.status).toBe(200);
    expect(got.body.id).toBe(pay.id);

    const hook = await postWebhook(ctx.http, webhookFor(pay, 'SUCCESS'));
    expect(hook.status).toBe(200);
    expect(hook.body).toEqual({ received: true });

    expect((await ctx.prisma.booking.findUnique({ where: { id: booking.id } }))!.status).toBe('CONFIRMED');
    expect((await ctx.prisma.payment.findUnique({ where: { id: pay.id } }))!.status).toBe('SUCCESS');
    const notifs = await ctx.prisma.notification.count({ where: { userId: user.id, type: 'BOOKING_CONFIRMED' } });
    expect(notifs).toBe(1);
  });

  it('GET /payments/:id: begona foydalanuvchi 403, tokensiz 401, mavjud emas 404, UUID emas 400', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 11);
    const pay = await initiatePayment(ctx.http, user, booking.id);

    await ctx.http.get(`/api/payments/${pay.id}`).set('Authorization', `Bearer ${other.token}`).expect(403);
    await ctx.http.get(`/api/payments/${pay.id}`).expect(401);
    await ctx.http
      .get('/api/payments/00000000-0000-4000-8000-000000000000')
      .set('Authorization', `Bearer ${user.token}`)
      .expect(404);
    await ctx.http.get('/api/payments/not-a-uuid').set('Authorization', `Bearer ${user.token}`).expect(400);
  });

  it('initiate: begona bron 403, tokensiz 401, noto\'g\'ri bookingId 400, ikkinchi marta 400', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 12);

    await ctx.http.post('/api/payments/initiate').send({ bookingId: booking.id }).expect(401);
    await ctx.http
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${other.token}`)
      .send({ bookingId: booking.id })
      .expect(403);
    await ctx.http
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ bookingId: 'abc' })
      .expect(400);

    await initiatePayment(ctx.http, user, booking.id);
    const again = await ctx.http
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ bookingId: booking.id });
    expect(again.status).toBe(400);
    expect(again.body.error).toBe('BOOKING_INVALID_STATE');
  });
});
