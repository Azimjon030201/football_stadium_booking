import {
  cleanup, createBooking, createE2eApp, createFixture, E2eCtx, Fixture,
  initiatePayment, postWebhook, registerAndLogin, TestUser, webhookFor,
} from './helpers/e2e';

describe('Duplicate webhook (e2e): idempotentlik', () => {
  let ctx: E2eCtx;
  let fx: Fixture;
  let user: TestUser;

  beforeAll(async () => {
    ctx = await createE2eApp();
    fx = await createFixture(ctx.prisma, 'dup');
    user = await registerAndLogin(ctx.http, 'dup-user');
  });

  afterAll(async () => {
    await cleanup(ctx.prisma, fx, [user]);
    await ctx.app.close();
  });

  const confirmedCount = () =>
    ctx.prisma.notification.count({ where: { userId: user.id, type: 'BOOKING_CONFIRMED' } });

  it('bir xil SUCCESS webhook ketma-ket ikki marta: ikkalasi 200, 1 ta Payment, 1 ta bildirishnoma', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 10);
    const pay = await initiatePayment(ctx.http, user, booking.id);
    const payload = webhookFor(pay, 'SUCCESS');
    const before = await confirmedCount();

    const first = await postWebhook(ctx.http, payload);
    const second = await postWebhook(ctx.http, payload);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect((await ctx.prisma.booking.findUnique({ where: { id: booking.id } }))!.status).toBe('CONFIRMED');
    expect(await ctx.prisma.payment.count({ where: { bookingId: booking.id } })).toBe(1);
    expect((await confirmedCount()) - before).toBe(1);
  });

  it('bir vaqtda (parallel) 2 ta bir xil webhook: baribir 1 ta bildirishnoma', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 11);
    const pay = await initiatePayment(ctx.http, user, booking.id);
    const payload = webhookFor(pay, 'SUCCESS');
    const before = await confirmedCount();

    const [a, b] = await Promise.all([postWebhook(ctx.http, payload), postWebhook(ctx.http, payload)]);

    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    expect((await ctx.prisma.booking.findUnique({ where: { id: booking.id } }))!.status).toBe('CONFIRMED');
    expect((await confirmedCount()) - before).toBe(1);
  });

  it('SUCCESS dan keyin kelgan FAILED webhook holatni buzmaydi', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 12);
    const pay = await initiatePayment(ctx.http, user, booking.id);

    await postWebhook(ctx.http, webhookFor(pay, 'SUCCESS')).expect(200);
    const late = await postWebhook(ctx.http, webhookFor(pay, 'FAILED', { failureReason: 'LATE' }));

    expect(late.status).toBe(200);
    expect((await ctx.prisma.booking.findUnique({ where: { id: booking.id } }))!.status).toBe('CONFIRMED');
    expect((await ctx.prisma.payment.findUnique({ where: { id: pay.id } }))!.status).toBe('SUCCESS');
  });
});
