import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { InvokeCommand, LambdaClient } from '@aws-sdk/client-lambda';
import { DeleteCommand, DynamoDBDocumentClient, PutCommand } from '@aws-sdk/lib-dynamodb';
import { mapTempToColdBoost } from '../src/lib/weather.mjs';
import { resolveStackConfig } from './seed.mjs';

// Local-only demo script (not a public HTTP route).
// Simulates a cold-wave night so judges can see the live alert + Most Urgent Run boost.
async function main() {
  const stack = await resolveStackConfig();
  if (!stack.weatherTable) {
    throw new Error('WeatherTableName stack output missing. Deploy backend first.');
  }

  const ddb = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const isReset = process.argv.includes('--reset');

  if (isReset) {
    await ddb.send(
      new DeleteCommand({
        TableName: stack.weatherTable,
        Key: { areaName: 'North Station' }
      })
    );
    if (stack.weatherSyncFunctionName) {
      const lambda = new LambdaClient({});
      const res = await lambda.send(
        new InvokeCommand({ FunctionName: stack.weatherSyncFunctionName, Payload: Buffer.from('{}') })
      );
      console.log(
        'Cleared simulated cold alert and synced live Open-Meteo forecast:',
        Buffer.from(res.Payload).toString('utf8')
      );
    } else {
      console.log('Cleared simulated cold alert.');
    }
    return;
  }

  const areaArg = process.argv.find((a) => a.startsWith('--area='))?.split('=')[1];
  const tempArg = process.argv.find((a) => a.startsWith('--temp='))?.split('=')[1];

  const areaName = areaArg || 'North Station';
  const minTempC = tempArg !== undefined ? Number(tempArg) : 2.5;
  if (!Number.isFinite(minTempC)) {
    throw new Error('Invalid --temp value');
  }

  const multiplier = mapTempToColdBoost(minTempC);
  const now = new Date().toISOString();

  await ddb.send(
    new PutCommand({
      TableName: stack.weatherTable,
      Item: {
        areaName,
        minTempC,
        multiplier,
        simulated: true,
        updatedAt: now
      }
    })
  );

  console.log(
    `Simulated cold-wave override saved: ${areaName} -> ${minTempC}°C (x${multiplier} boost, simulated=true).`
  );
  console.log('Run "node scripts/demo-cold-wave.mjs --reset" to restore live Open-Meteo values.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
