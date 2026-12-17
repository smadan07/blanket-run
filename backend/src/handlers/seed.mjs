import { DeleteCommand, PutCommand, ScanCommand } from '@aws-sdk/lib-dynamodb';
import { ddb, TABLES } from '../lib/db.mjs';
import { json } from '../lib/http.mjs';

const SAMPLE_POINTS = [
  {
    pointId: 'pt-north-hall',
    areaName: 'North Station',
    name: 'Pinecone Community Hall',
    addressHint: '14 Cedar Way (Lobby Drop-off)',
    blanketsAvailable: 12,
    jacketsAvailable: 6
  },
  {
    pointId: 'pt-north-cafe',
    areaName: 'North Station',
    name: 'Snowbell Roasters Depot',
    addressHint: '88 Rail Square (Side Counter)',
    blanketsAvailable: 4,
    jacketsAvailable: 5
  },
  {
    pointId: 'pt-oldtown-lib',
    areaName: 'Old Town',
    name: 'Frosty Oak Library',
    addressHint: '3 Market Lane (Front Desk)',
    blanketsAvailable: 9,
    jacketsAvailable: 8
  },
  {
    pointId: 'pt-river-gym',
    areaName: 'Riverside',
    name: 'Evergreen Sports Annex',
    addressHint: '21 River Walk (Gate B)',
    blanketsAvailable: 15,
    jacketsAvailable: 10
  }
];

const SAMPLE_SHELTERS = [
  {
    shelterId: 'sh-north-warmth',
    areaName: 'North Station',
    name: 'Snowdrop Night Shelter',
    urgency: 'High — cold snap tonight',
    notes: 'Adult & family wool blankets prioritized before 8 PM.',
    blanketsNeeded: 10,
    jacketsNeeded: 4,
    blanketsDelivered: 6,
    jacketsDelivered: 3
  },
  {
    shelterId: 'sh-oldtown-hearth',
    areaName: 'Old Town',
    name: 'Winter Hearth House',
    urgency: 'Medium — weekend intake',
    notes: 'Need warm winter coats and fleece blankets.',
    blanketsNeeded: 8,
    jacketsNeeded: 6,
    blanketsDelivered: 4,
    jacketsDelivered: 2
  },
  {
    shelterId: 'sh-river-haven',
    areaName: 'Riverside',
    name: 'Lantern Creek Haven',
    urgency: 'High — overnight beds full',
    notes: 'Heavy insulated jackets especially helpful.',
    blanketsNeeded: 12,
    jacketsNeeded: 8,
    blanketsDelivered: 5,
    jacketsDelivered: 4
  }
];

async function clearTable(tableName, keyName) {
  const res = await ddb.send(new ScanCommand({ TableName: tableName }));
  if (!res.Items?.length) return;
  await Promise.all(
    res.Items.map((item) =>
      ddb.send(new DeleteCommand({ TableName: tableName, Key: { [keyName]: item[keyName] } }))
    )
  );
}

export async function handler() {
  try {
    await Promise.all([
      clearTable(TABLES.POINTS, 'pointId'),
      clearTable(TABLES.SHELTERS, 'shelterId'),
      clearTable(TABLES.CLAIMS, 'claimId')
    ]);

    const now = new Date().toISOString();

    await Promise.all([
      ...SAMPLE_POINTS.map((point) =>
        ddb.send(
          new PutCommand({
            TableName: TABLES.POINTS,
            Item: { ...point, updatedAt: now }
          })
        )
      ),
      ...SAMPLE_SHELTERS.map((shelter) =>
        ddb.send(
          new PutCommand({
            TableName: TABLES.SHELTERS,
            Item: { ...shelter, updatedAt: now }
          })
        )
      )
    ]);

    return json(200, {
      message: 'Demo winter data loaded.',
      pointsCount: SAMPLE_POINTS.length,
      sheltersCount: SAMPLE_SHELTERS.length
    });
  } catch (err) {
    console.error('Seed error:', err);
    return json(500, { message: 'Could not seed demo data.' });
  }
}
