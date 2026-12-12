import { BookingExpiryService } from '../src/bookings/booking-expiry.service';
import {
  cleanup, createBooking, createE2eApp, createFixture, E2eCtx, Fixture,
  initiatePayment, postWebhook, registerAndLogin, TestUser, webhookFor,
} from './helpers/e2e';

describe('Payment failure & security (e2e)', () => {
  let ctx: E2eCtx;
  let fx: Fixture;
  let user: TestUser;

  beforeAll(async () => {
    ctx = await createE2eApp();
    fx = await createFixture(ctx.prisma, 'fail');
    user = await registerAndLogin(ctx.http, 'fail-user');
  });

  afterAll(async () => {
    await cleanup(ctx.prisma, fx, [user]);
    await ctx.app.close();
  });

  const bookingStatus = async (id: string) =>
    (await ctx.prisma.booking.findUnique({ where: { id } }))!.status;

  it('FAILED webhook: Payment FAILED, bron PENDING, PAYMENT_FAILED bildirishnoma', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 10);
    const pay = await initiatePayment(ctx.http, user, booking.id);

    const res = await postWebhook(ctx.http, webhookFor(pay, 'FAILED', { failureReason: 'INSUFFICIENT_FUNDS' }));

    expect(res.status).toBe(200);
    expect((await ctx.prisma.payment.findUnique({ where: { id: pay.id } }))!.status).toBe('FAILED');
    expect(await bookingStatus(booking.id)).toBe('PENDING');
    expect(await ctx.prisma.notification.count({ where: { userId: user.id, type: 'PAYMENT_FAILED' } })).toBeGreaterThan(0);
  });

  it('FAILED dan keyin qayta urinish: yangi kalit, eski webhook e\'tiborsiz, yangisi bronni tasdiqlaydi', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 11);
    const first = await initiatePayment(ctx.http, user, booking.id);
    await postWebhook(ctx.http, webhookFor(first, 'FAILED')).expect(200);

    const retry = await initiatePayment(ctx.http, user, booking.id);
    expect(retry.idempotencyKey).not.toBe(first.idempotencyKey);
    expect(retry.id).toBe(first.id); // Payment.bookingId UNIQUE: bir xil qator qayta ishlatiladi

    // Eski urinishning kech kelgan SUCCESS webhooki yangi urinishni buzmasligi kerak
    const stale = await postWebhook(ctx.http, webhookFor(first, 'SUCCESS'));
    expect(stale.status).toBe(200);
    expect(await bookingStatus(booking.id)).toBe('PAYMENT_PENDING');

    await postWebhook(ctx.http, webhookFor(retry, 'SUCCESS')).expect(200);
    expect(await bookingStatus(booking.id)).toBe('CONFIRMED');
  });

  it('summa mos kelmasa 400 PAYMENT_AMOUNT_MISMATCH, bron o\'zgarmaydi', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 12);
    const pay = await initiatePayment(ctx.http, user, booking.id);

    const res = await postWebhook(ctx.http, webhookFor(pay, 'SUCCESS', { amount: Number(pay.amount) + 1 }));

    expect(res.status).toBe(400);
    expect(res.body.error).toBe('PAYMENT_AMOUNT_MISMATCH');
    expect(await bookingStatus(booking.id)).toBe('PAYMENT_PENDING');
  });

  it('imzo: yo\'q -> 403, noto\'g\'ri -> 403 (bron o\'zgarmaydi)', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 13);
    const pay = await initiatePayment(ctx.http, user, booking.id);
    const payload = webhookFor(pay, 'SUCCESS');

    expect((await postWebhook(ctx.http, payload, null)).status).toBe(403);
    expect((await postWebhook(ctx.http, payload, 'deadbeef')).status).toBe(403);
    expect(await bookingStatus(booking.id)).toBe('PAYMENT_PENDING');
  });

  it('noma\'lum provider -> 400', async () => {
    const res = await ctx.http.post('/api/payments/webhook/stripe').send({});
    expect([400, 404]).toContain(res.status);
  });

  it('muddati o\'tgan bron EXPIRED bo\'ladi va unga to\'lov boshlab bo\'lmaydi', async () => {
    const booking = await createBooking(ctx.http, user, fx.fieldId, 14);
    await ctx.prisma.booking.update({
      where: { id: booking.id },
      data: { createdAt: new Date(Date.now() - 60 * 60 * 1000) }, // 1 soat oldin
    });

    // Cron'ni kutmaymiz, metodni to'g'ridan-to'g'ri chaqiramiz
    await ctx.app.get(BookingExpiryService).expireStaleBookings();

    expect(await bookingStatus(booking.id)).toBe('EXPIRED');
    const res = await ctx.http
      .post('/api/payments/initiate')
      .set('Authorization', `Bearer ${user.token}`)
      .send({ bookingId: booking.id });
    expect(res.status).toBe(400);
    expect(res.body.error).toBe('BOOKING_INVALID_STATE');
  });
});
