import 'reflect-metadata';
import * as dotenv from 'dotenv';
import { DataSource } from 'typeorm';
import { buildTypeOrmOptions, dbSettingsFromEnv } from './typeorm.config';

dotenv.config({ path: ['.env', '../../.env'] });

export const dataSource = new DataSource(buildTypeOrmOptions(dbSettingsFromEnv()));
export default dataSource;
