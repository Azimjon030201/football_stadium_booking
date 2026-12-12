import { randomUUID } from 'crypto';
import { createE2eApp, E2eCtx, registerAndLogin, TestUser } from './helpers/e2e';

// Eslatma: bu test seed'ga bog'liq emas. O'zining 4 ta stadionini yaratadi va
// har so'rovda `search=<TOKEN>` bilan faqat o'zinikini ko'radi.
describe('Stadium search & filters (e2e)', () => {
  let ctx: E2eCtx;
  let owner: TestUser;
  const TOKEN = `Srch${randomUUID().slice(0, 8)}`;
  const names = {
    A: `Alpha Arena ${TOKEN}`, // ACTIVE:  INDOOR 250000
    B: `Beta Pitch ${TOKEN}`, //  ACTIVE:  ARTIFICIAL_GRASS 150000 + INDOOR 400000
    C: `Gamma Arena ${TOKEN}`, // DRAFT:   INDOOR 250000 (mehmonga ko'rinmaydi)
    D: `Delta Arena ${TOKEN}`, // ACTIVE:  OUTDOOR 100000
  };

  const mkStadium = (name: string, status: 'ACTIVE' | 'DRAFT', fields: Array<[string, number]>) =>
    ctx.prisma.stadium.create({
      data: {
        ownerId: owner.id,
        name,
        address: 'Search street 1, Toshkent',
        latitude: 41.3,
        longitude: 69.2,
        phone: '+998901234567',
        status,
        fields: {
          create: fields.map(([fieldType, price], i) => ({
            name: `F${i}`,
            fieldType: fieldType as any,
            capacity: 10,
            pricePerHour: price,
            isActive: true,
          })),
        },
      },
    });

  const search = async (qs: string, token?: string) => {
    const req = ctx.http.get(`/api/stadiums?search=${TOKEN}${qs}`);
    return token ? req.set('Authorization', `Bearer ${token}`) : req;
  };
  const namesOf = (res: any): string[] => res.body.data.map((s: any) => s.name).sort();

  beforeAll(async () => {
    ctx = await createE2eApp();
    owner = await registerAndLogin(ctx.http, 'srch-owner');
    await ctx.prisma.user.update({ where: { id: owner.id }, data: { role: 'OWNER', isOwnerVerified: true } });
    const relogin = await ctx.http.post('/api/auth/login').send({ email: owner.email, password: 'Abcdef12' });
    owner.token = relogin.body.accessToken; // rol tokenga login paytida yoziladi

    await mkStadium(names.A, 'ACTIVE', [['INDOOR', 250000]]);
    await mkStadium(names.B, 'ACTIVE', [['ARTIFICIAL_GRASS', 150000], ['INDOOR', 400000]]);
    await mkStadium(names.C, 'DRAFT', [['INDOOR', 250000]]);
    await mkStadium(names.D, 'ACTIVE', [['OUTDOOR', 100000]]);
  });

  afterAll(async () => {
    try {
      await ctx.prisma.stadium.deleteMany({ where: { name: { contains: TOKEN } } });
      await ctx.prisma.user.deleteMany({ where: { id: owner.id } });
    } catch (e) {
      console.warn('cleanup warning:', (e as Error).message);
    }
    await ctx.app.close();
  });

  it('search: katta-kichik harf farqsiz; mehmon faqat ACTIVE ko\'radi (DRAFT yo\'q)', async () => {
    const res = await ctx.http.get(`/api/stadiums?search=${TOKEN.toUpperCase()}`);
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual([names.A, names.B, names.D].sort());
    expect(res.body.meta.total).toBe(3);
  });

  it('search: manzil bo\'yicha ham topadi', async () => {
    const res = await ctx.http.get(`/api/stadiums?search=${encodeURIComponent('Search street')}`);
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual(expect.arrayContaining([names.A, names.B, names.D]));
  });

  it('fieldType=INDOOR: INDOOR maydoni bor stadionlar (A, B)', async () => {
    const res = await search('&fieldType=INDOOR');
    expect(namesOf(res)).toEqual([names.A, names.B].sort());
  });

  it('minPrice/maxPrice: faqat oraliqdagi narxli maydoni bor stadionlar', async () => {
    const res = await search('&minPrice=200000&maxPrice=300000');
    expect(namesOf(res)).toEqual([names.A]);
  });

  it('turi va narx BIR maydonda mos kelishi kerak (B ning INDOOR i 400000, arzoni esa o\'t)', async () => {
    const res = await search('&fieldType=INDOOR&maxPrice=300000');
    expect(namesOf(res)).toEqual([names.A]);
  });

  it('hammasi birga (AND): search + fieldType + minPrice', async () => {
    const res = await ctx.http.get(`/api/stadiums?search=arena%20${TOKEN}&fieldType=INDOOR&minPrice=200000`);
    expect(res.status).toBe(200);
    expect(namesOf(res)).toEqual([names.A]);
  });

  it('egasi o\'z DRAFT stadionini ko\'radi, mehmon ko\'rmaydi', async () => {
    const asOwner = await search('', owner.token);
    expect(namesOf(asOwner)).toContain(names.C);
    const asGuest = await search('');
    expect(namesOf(asGuest)).not.toContain(names.C);
  });

  it('pagination: meta.total filtrlangan songa teng', async () => {
    const res = await search('&page=1&limit=2');
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(2);
    expect(res.body.meta).toMatchObject({ page: 1, limit: 2, total: 3, totalPages: 2 });
  });

  it.each([
    ['minPrice > maxPrice', '&minPrice=300&maxPrice=100'],
    ['noma\'lum fieldType', '&fieldType=NOTHING'],
    ['manfiy minPrice', '&minPrice=-5'],
    ['son emas minPrice', '&minPrice=abc'],
    ['limit > 100', '&limit=101'],
  ])('%s -> 400', async (_title, qs) => {
    const res = await search(qs);
    expect(res.status).toBe(400);
  });
});
