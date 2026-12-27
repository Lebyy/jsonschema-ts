#!/usr/bin/env node
// validate <schema.json> <instance.json> [--quiet] [--json]
// exit 0 = valid, 1 = invalid, 2 = usage / unreadable / invalid schema.
import fs from 'node:fs';
import { Validator, SchemaError, type Schema } from '../src/index.ts';

const args = process.argv.slice(2);
const quiet = args.includes('--quiet');
const asJson = args.includes('--json');
const files = args.filter((a) => !a.startsWith('--'));

const usage = (msg: string): never => {
  console.error(`validate: ${msg}`);
  console.error('usage: validate <schema.json> <instance.json> [--quiet] [--json]');
  process.exit(2);
};

if (files.length !== 2) usage('expected a schema file and an instance file');

let schema: Schema;
let instance: unknown;
try {
  schema = JSON.parse(fs.readFileSync(files[0], 'utf8'));
} catch (e) {
  usage(`cannot read schema ${files[0]}: ${(e as Error).message}`);
}
try {
  instance = JSON.parse(fs.readFileSync(files[1], 'utf8'));
} catch (e) {
  usage(`cannot read instance ${files[1]}: ${(e as Error).message}`);
}

let result;
try {
  result = new Validator(schema).validate(instance);
} catch (e) {
  if (e instanceof SchemaError) usage(`invalid schema: ${e.message}`);
  throw e;
}

if (asJson) {
  console.log(JSON.stringify({ valid: result.valid, errors: result.errors }, null, 2));
} else if (!quiet) {
  if (result.valid) {
    console.log('valid');
  } else {
    for (const err of result.errors) {
      console.log(`invalid ${err.instancePath || '/'} [${err.keyword}] ${JSON.stringify(err.params)}`);
    }
    console.log(`${result.errors.length} error(s)`);
  }
}
process.exit(result.valid ? 0 : 1);
