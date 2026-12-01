'use strict';

const mongoose = require('mongoose');
const path = require('node:path');

require('dotenv').config({
  path: path.resolve(__dirname, '../.env'),
  quiet: true
});

const TARGET_DB = 'cinenow_single_cinema_test';
const apply = process.argv.includes('--apply');

const operatingValidator = {
  $and: [
    {
      $jsonSchema: {
        bsonType: 'object',
        properties: {
          operatingStatus: {
            enum: ['OPEN', 'CLOSED']
          },
          closureReason: {
            bsonType: 'string',
            maxLength: 500
          },
          operatingStatusChangedAt: {
            bsonType: ['date', 'null']
          },
          operatingStatusChangedBy: {
            bsonType: ['objectId', 'null']
          }
        }
      }
    },
    {
      $or: [
        {
          operatingStatus: 'CLOSED',
          closureReason: {
            $type: 'string',
            $regex: '\\S'
          },
          operatingStatusChangedAt: {
            $type: 'date'
          },
          operatingStatusChangedBy: {
            $type: 'objectId'
          },
          $expr: {
            $gte: [
              {
                $strLenCP: {
                  $trim: {
                    input: {
                      $cond: [
                        {
                          $eq: [
                            { $type: '$closureReason' },
                            'string'
                          ]
                        },
                        '$closureReason',
                        ''
                      ]
                    }
                  }
                }
              },
              5
            ]
          }
        },
        {
          $and: [
            {
              $or: [
                { operatingStatus: 'OPEN' },
                { operatingStatus: { $exists: false } }
              ]
            },
            {
              $or: [
                { closureReason: '' },
                { closureReason: { $exists: false } }
              ]
            }
          ]
        }
      ]
    }
  ]
};

async function main() {
  if (
    apply &&
    process.env.CINENOW_OPERATING_VALIDATOR_CONFIRM !== TARGET_DB
  ) {
    throw new Error('TEST DATABASE CONFIRMATION REQUIRED');
  }

  const source = process.env.MONGODB_URI;

  if (!source) {
    throw new Error('MONGODB_URI NOT CONFIGURED');
  }

  const uri = new URL(source);

  if (uri.pathname !== '/cinenow') {
    throw new Error('UNEXPECTED SOURCE DATABASE');
  }

  uri.pathname = '/' + TARGET_DB;

  if (!uri.searchParams.has('authSource')) {
    uri.searchParams.set(
      'authSource',
      uri.protocol === 'mongodb+srv:' ? 'admin' : 'cinenow'
    );
  }

  await mongoose.connect(uri.toString(), {
    serverSelectionTimeoutMS: 10000,
    autoIndex: false,
    autoCreate: false
  });

  const db = mongoose.connection.db;

  if (db.databaseName !== TARGET_DB) {
    throw new Error('DATABASE SAFETY CHECK FAILED');
  }

  const metadata = await db
    .listCollections({ name: 'cinemas' })
    .toArray();

  if (metadata.length !== 1) {
    throw new Error('CINEMA COLLECTION NOT FOUND');
  }

  const options = metadata[0].options || {};
  const existing = options.validator;

  if (
    !existing ||
    Object.keys(existing).length === 0 ||
    (options.validationLevel || 'strict') !== 'strict' ||
    (options.validationAction || 'error') !== 'error'
  ) {
    throw new Error('EXISTING VALIDATOR SAFETY CHECK FAILED');
  }

  const alreadyApplied = Array.isArray(existing.$and) &&
    existing.$and.some(
      item =>
        JSON.stringify(item) ===
        JSON.stringify(operatingValidator)
    );

  const validator = alreadyApplied
    ? existing
    : {
        $and: [
          existing,
          operatingValidator
        ]
      };

  const invalid = await db.collection('cinemas')
    .countDocuments({
      $nor: [validator]
    });

  console.log('DATABASE:', db.databaseName);
  console.log('INVALID DOCUMENTS:', invalid);
  console.log('MODE:', apply ? 'APPLY' : 'DRY RUN');

  if (invalid !== 0) {
    throw new Error('INVALID CINEMA DATA - MIGRATION ABORTED');
  }

  if (apply && !alreadyApplied) {
    await db.command({
      collMod: 'cinemas',
      validator,
      validationLevel: 'strict',
      validationAction: 'error'
    });

    console.log('CINEMA OPERATING VALIDATOR: APPLIED');
  } else {
    console.log(
      alreadyApplied
        ? 'CINEMA OPERATING VALIDATOR: KEEP'
        : 'CINEMA OPERATING VALIDATOR: READY'
    );
  }

  console.log('EXISTING VALIDATOR: PRESERVED');
  console.log('ROOM AND SEAT VALIDATORS: UNCHANGED');
}

main()
  .catch(error => {
    console.error('MIGRATION FAILED:', error.name, error.code || '');
    process.exitCode = 1;
  })
  .finally(async () => {
    await mongoose.disconnect();
  });
