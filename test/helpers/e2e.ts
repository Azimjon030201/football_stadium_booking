import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ThrottlerGuard } from '@nestjs/throttler';
import { createHmac, randomUUID } from 'crypto';
import request = require('supertest');
import { AppModule } from '../../src/app.module';
import { AllExceptionsFilter } from '../../src/common/filters/all-exceptions.filter';
import { PrismaService } from '../../src/prisma/prisma.service';

/** Test uchun webhook sirri. Guard process.env.PAYMENT_WEBHOOK_SECRET ni har so'rovda o'qiydi. */
export const WEBHOOK_SECRET = 'e2e-webhook-secret';

export interface E2eCtx {
  app: INestApplication;
  prisma: PrismaService;
  http: ReturnType<typeof request>;
}

/**
 * Haqiqiy AppModule bilan test ilova.
 * - rawBody: true  -> WebhookSignatureGuard HMAC'ni xom tanadan hisoblay oladi
 * - ThrottlerGuard o'chirilgan -> register/login 5/15 daqiqa limitga tushmaydi
 * - imzoni o'tkazib yuborish (SKIP_SIGNATURE) o'chiriladi: testlar HAQIQIY imzo bilan ishlaydi
 */
export async function createE2eApp(): Promise<E2eCtx> {
  process.env.PAYMENT_WEBHOOK_SECRET = WEBHOOK_SECRET;
  delete process.env.PAYMENT_WEBHOOK_SKIP_SIGNATURE;

  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideGuard(ThrottlerGuard)
    .useValue({ canActivate: () => true })
    .compile();

  const app = moduleRef.createNestApplication({ rawBody: true });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalFilters(new AllExceptionsFilter());
  await app.init();

  return { app, prisma: app.get(PrismaService), http: request(app.getHttpServer()) };
}

export interface Fixture {
  ownerId: string;
  stadiumId: string;
  fieldId: string;
}

/** Har test fayli uchun alohida owner + stadion + maydon (08:00-23:00, har kuni). */
export async function createFixture(prisma: PrismaService, label: string): Promise<Fixture> {
  const owner = await prisma.user.create({
    data: {
      email: `owner-${label}-${randomUUID()}@e2e.local`,
      passwordHash: 'not-a-real-hash',
      firstName: 'Owner',
      lastName: label,
      role: 'OWNER',
      isOwnerVerified: true,
      status: 'ACTIVE',
    },
  });
  const stadium = await prisma.stadium.create({
    data: {
      ownerId: owner.id,
      name: `E2E ${label} ${randomUUID().slice(0, 8)}`,
      address: 'E2E street 1',
      latitude: 41.2995,
      longitude: 69.2401,
      phone: '+998901234567',
      status: 'ACTIVE',
    },
  });
  const field = await prisma.field.create({
    data: {
      stadiumId: stadium.id,
      name: 'E2E Pitch',
      fieldType: 'ARTIFICIAL_GRASS',
      capacity: 10,
      size: '30x40',
      pricePerHour: 150000,
      isActive: true,
      workingHours: {
        create: [0, 1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({
          dayOfWeek,
          openTime: '08:00',
          closeTime: '23:00',
          isClosed: false,
        })),
      },
    },
  });
  return { ownerId: owner.id, stadiumId: stadium.id, fieldId: field.id };
}

export interface TestUser {
  id: string;
  email: string;
  token: string;
}

/** register (token QAYTARMAYDI) -> login (token shu yerdan). Parol qoidasiga mos: katta+kichik+raqam. */
export async function registerAndLogin(http: E2eCtx['http'], label: string): Promise<TestUser> {
  const email = `${label}-${randomUUID()}@e2e.local`;
  const password = 'Abcdef12';
  await http
    .post('/api/auth/register')
    .send({ email, password, firstName: 'Test', lastName: label })
    .expect(201);
  const login = await http.post('/api/auth/login').send({ email, password });
  // Hozir login 201 qaytaradi (Branch 9 dan keyin 200). Ikkalasini ham qabul qilamiz.
  expect([200, 201]).toContain(login.status);
  return { id: login.body.user.id, email, token: login.body.accessToken };
}

/**
 * Ertangi kun, Toshkent vaqti (UTC+5) bilan `hourLocal`:00 dan 1 soat.
 * `dayOffset` va soatni o'zgartirib, bir maydonda to'qnashmaydigan slotlar olinadi.
 */
export function slot(hourLocal: number, dayOffset = 1): { startTime: string; endTime: string } {
  const now = new Date();
  const start = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + dayOffset, hourLocal - 5, 0, 0),
  );
  const end = new Date(start.getTime() + 60 * 60 * 1000);
  return { startTime: start.toISOString(), endTime: end.toISOString() };
}

/** Bron yaratadi va javobni tekshiradi. */
export async function createBooking(
  http: E2eCtx['http'],
  user: TestUser,
  fieldId: string,
  hourLocal: number,
  dayOffset = 1,
) {
  const res = await http
    .post('/api/bookings')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ fieldId, ...slot(hourLocal, dayOffset) });
  expect(res.status).toBe(201);
  return res.body as { id: string; status: string; price: string | number };
}

/** To'lovni boshlaydi (POST /payments/initiate) va javobni qaytaradi. */
export async function initiatePayment(http: E2eCtx['http'], user: TestUser, bookingId: string) {
  const res = await http
    .post('/api/payments/initiate')
    .set('Authorization', `Bearer ${user.token}`)
    .send({ bookingId });
  expect(res.status).toBe(201);
  return res.body as {
    id: string;
    bookingId: string;
    status: string;
    amount: string;
    transactionId: string;
    idempotencyKey: string;
  };
}

export interface WebhookPayload {
  transactionId: string;
  bookingId: string;
  idempotencyKey: string;
  status: 'SUCCESS' | 'FAILED';
  amount: number;
  failureReason?: string;
}

/** HMAC-SHA256(xom tana, WEBHOOK_SECRET) -> hex. Server ham xuddi shunday hisoblaydi. */
export function sign(rawBody: string): string {
  return createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
}

/**
 * Webhook yuboradi. Tana JSON.stringify bilan BIR MARTA qilinadi va aynan shu satr
 * ham imzolanadi, ham yuboriladi (aks holda imzo mos kelmaydi).
 * `signature`: undefined -> to'g'ri imzo; string -> shu imzo; null -> imzosiz.
 */
export function postWebhook(
  http: E2eCtx['http'],
  payload: WebhookPayload,
  signature?: string | null,
) {
  const raw = JSON.stringify(payload);
  const req = http.post('/api/payments/webhook/mock').set('Content-Type', 'application/json');
  if (signature !== null) req.set('x-signature', signature ?? sign(raw));
  return req.send(raw);
}

/** Webhook payloadini initiate javobidan quradi. */
export function webhookFor(
  pay: { bookingId: string; idempotencyKey: string; amount: string; transactionId: string },
  status: 'SUCCESS' | 'FAILED' = 'SUCCESS',
  extra: Partial<WebhookPayload> = {},
): WebhookPayload {
  return {
    transactionId: pay.transactionId,
    bookingId: pay.bookingId,
    idempotencyKey: pay.idempotencyKey,
    status,
    amount: Number(pay.amount),
    ...extra,
  };
}

/** Fixture va foydalanuvchilar yaratgan hamma narsani o'chiradi (xato bo'lsa ham testni yiqitmaydi). */
export async function cleanup(prisma: PrismaService, fixture: Fixture, users: TestUser[]): Promise<void> {
  const userIds = users.map((u) => u.id);
  try {
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.payment.deleteMany({ where: { booking: { fieldId: fixture.fieldId } } });
    await prisma.booking.deleteMany({ where: { fieldId: fixture.fieldId } });
    await prisma.stadium.delete({ where: { id: fixture.stadiumId } }); // field + workingHours cascade
    await prisma.user.deleteMany({ where: { id: { in: [...userIds, fixture.ownerId] } } });
  } catch (e) {
    // Tozalash muvaffaqiyatsiz bo'lsa ham test natijasiga ta'sir qilmasin
    // eslint-disable-next-line no-console
    console.warn('e2e cleanup warning:', (e as Error).message);
  }
}
