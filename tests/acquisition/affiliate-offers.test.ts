import { beforeEach, describe, expect, it } from 'vite-plus/test';
import { call, createStaff } from '../helpers';
import type { StaffRow } from '../helpers/factories';

let member: StaffRow;

beforeEach(async () => {
  member = await createStaff({ role: 'staff' });
});

describe('/api/affiliate-offers', () => {
  it('作成・一覧・1件・更新', async () => {
    const created = await call('POST', '/api/affiliate-offers', {
      bearer: member.apiKey,
      json: { name: ' Offer A ', rewardAmount: 500, rewardMiles: 10 },
    });
    expect(created.status).toBe(201);
    const offer = created.json().data;
    expect(offer).toMatchObject({ name: 'Offer A', rewardAmount: 500, rewardMiles: 10, mileageProgramId: 'default', isActive: true, tagId: null });

    const updated = await call('PUT', `/api/affiliate-offers/${offer.id}`, { bearer: member.apiKey, json: { isActive: false, description: 'd' } });
    expect(updated.json().data).toMatchObject({ isActive: false, description: 'd', name: 'Offer A' });

    expect((await call('GET', '/api/affiliate-offers', { bearer: member.apiKey })).json().data).toHaveLength(1);
    expect((await call('GET', '/api/affiliate-offers?activeOnly=true', { bearer: member.apiKey })).json().data).toHaveLength(0);
    expect((await call('GET', `/api/affiliate-offers/${offer.id}`, { bearer: member.apiKey })).json().data.id).toBe(offer.id);
  });

  it('入力の誤りは 400、無い id は 404', async () => {
    expect((await call('POST', '/api/affiliate-offers', { bearer: member.apiKey, json: {} })).json()).toEqual({ success: false, error: 'name is required' });
    expect((await call('POST', '/api/affiliate-offers', { bearer: member.apiKey, json: { name: 'x', rewardAmount: -1 } })).json().error).toBe(
      'rewardAmount must be a non-negative integer',
    );
    expect((await call('PUT', '/api/affiliate-offers/missing', { bearer: member.apiKey, json: { name: '' } })).json().error).toBe('name cannot be empty');
    expect((await call('PUT', '/api/affiliate-offers/missing', { bearer: member.apiKey, json: {} })).status).toBe(404);
    expect((await call('GET', '/api/affiliate-offers/missing', { bearer: member.apiKey })).json().error).toBe('Offer not found');
  });

  it('未認証は 401', async () => {
    expect((await call('GET', '/api/affiliate-offers')).status).toBe(401);
    expect((await call('POST', '/api/affiliate-offers', { json: { name: 'x' } })).status).toBe(401);
  });
});
