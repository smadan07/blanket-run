import { CloudFormationClient, DescribeStacksCommand } from '@aws-sdk/client-cloudformation';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import {
  DeleteCommand,
  DynamoDBDocumentClient,
  PutCommand,
  ScanCommand
} from '@aws-sdk/lib-dynamodb';

export const SAMPLE_POINTS = [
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

export const SAMPLE_SHELTERS = [
  {
    shelterId: 'sh-north-warmth',
    areaName: 'North Station',
    name: 'Snowdrop Night Shelter',
    urgency: 'High',
    notes: 'Cold snap tonight — wool blankets prioritized before 8 PM.',
    blanketsNeeded: 10,
    jacketsNeeded: 4,
    blanketsDelivered: 6,
    jacketsDelivered: 3
  },
  {
    shelterId: 'sh-oldtown-hearth',
    areaName: 'Old Town',
    name: 'Winter Hearth House',
    urgency: 'Medium',
    notes: 'Weekend intake — warm winter coats and fleece blankets.',
    blanketsNeeded: 8,
    jacketsNeeded: 6,
    blanketsDelivered: 4,
    jacketsDelivered: 2
  },
  {
    shelterId: 'sh-river-haven',
    areaName: 'Riverside',
    name: 'Lantern Creek Haven',
    urgency: 'High',
    notes: 'Overnight beds full — heavy insulated jackets especially helpful.',
    blanketsNeeded: 12,
    jacketsNeeded: 8,
    blanketsDelivered: 5,
    jacketsDelivered: 4
  }
];

export async function resolveStackConfig(stackName = process.env.STACK_NAME || 'blanket-run-api') {
  if (process.env.POINTS_TABLE && process.env.SHELTERS_TABLE && process.env.CLAIMS_TABLE) {
    return {
      pointsTable: process.env.POINTS_TABLE,
      sheltersTable: process.env.SHELTERS_TABLE,
      claimsTable: process.env.CLAIMS_TABLE,
      apiUrl: process.env.API_URL || ''
    };
  }

  const cfn = new CloudFormationClient({});
  const res = await cfn.send(new DescribeStacksCommand({ StackName: stackName }));
  const outputs = res.Stacks?.[0]?.Outputs || [];
  const get = (key) => outputs.find((o) => o.OutputKey === key)?.OutputValue || '';

  return {
    pointsTable: get('PointsTableName'),
    sheltersTable: get('SheltersTableName'),
    claimsTable: get('ClaimsTableName'),
    weatherTable: get('WeatherTableName'),
    expireFunctionName: get('ExpireClaimsFunctionName'),
    weatherSyncFunctionName: get('WeatherSyncFunctionName'),
    proofsBucketName: get('ProofsBucketName'),
    apiUrl: get('ApiBaseUrl')
  };
}

async function clearTable(ddb, tableName, keyName) {
  let lastKey;
  do {
    const res = await ddb.send(
      new ScanCommand({ TableName: tableName, ExclusiveStartKey: lastKey })
    );
    if (res.Items?.length) {
      await Promise.all(
        res.Items.map((item) =>
          ddb.send(new DeleteCommand({ TableName: tableName, Key: { [keyName]: item[keyName] } }))
        )
      );
    }
    lastKey = res.LastEvaluatedKey;
  } while (lastKey);
}

export async function seedDatabase(config) {
  const { pointsTable, sheltersTable, claimsTable } = config || (await resolveStackConfig());
  if (!pointsTable || !sheltersTable || !claimsTable) {
    throw new Error('Could not resolve DynamoDB table names from stack outputs or env vars.');
  }

  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));

  await Promise.all([
    clearTable(ddb, pointsTable, 'pointId'),
    clearTable(ddb, sheltersTable, 'shelterId'),
    clearTable(ddb, claimsTable, 'claimId')
  ]);

  const now = new Date().toISOString();

  await Promise.all([
    ...SAMPLE_POINTS.map((point) =>
      ddb.send(new PutCommand({ TableName: pointsTable, Item: { ...point, updatedAt: now } }))
    ),
    ...SAMPLE_SHELTERS.map((shelter) =>
      ddb.send(
        new PutCommand({
          TableName: sheltersTable,
          Item: { ...shelter, lastConfirmedAt: now, unverified: false, updatedAt: now }
        })
      )
    )
  ]);

  return {
    pointsCount: SAMPLE_POINTS.length,
    sheltersCount: SAMPLE_SHELTERS.length
  };
}

const isMain = process.argv[1]?.endsWith('seed.mjs');
if (isMain) {
  seedDatabase()
    .then((res) => {
      console.log(
        `Seeded ${res.pointsCount} collection points and ${res.sheltersCount} shelters cleanly.`
      );
    })
    .catch((err) => {
      console.error('Seed failed:', err);
      process.exit(1);
    });
}
