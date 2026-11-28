import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class QueueConfigFields {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(80) slug?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(8) ticketPrefix?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) strategyKey?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() acceptingJoins?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) defaultLocale?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() askService?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() askPartySize?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) maxPartySize?: number;
  @ApiPropertyOptional() @IsOptional() @IsIn(['hidden', 'optional', 'required']) phoneMode?: 'hidden' | 'optional' | 'required';
  @ApiPropertyOptional() @IsOptional() @IsIn(['hidden', 'optional']) emailMode?: 'hidden' | 'optional';
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(480) defaultServiceMinutes?: number;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(30) @Max(3600) noShowGraceSeconds?: number;
  @ApiPropertyOptional() @ValidateIf((_o, v) => v !== null && v !== undefined) @IsInt() @Min(1) @Max(50) approachingThresholdPositions?: number | null;
  @ApiPropertyOptional() @ValidateIf((_o, v) => v !== null && v !== undefined) @IsInt() @Min(1) @Max(240) approachingThresholdMinutes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() priorityEnabled?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsIn(['daily', 'never']) ticketCounterReset?: 'daily' | 'never';
  @ApiPropertyOptional() @ValidateIf((_o, v) => v !== null && v !== undefined) @IsInt() @Min(1) maxWaiting?: number | null;
}

export class CreateQueueDto extends QueueConfigFields {
  @ApiProperty() @IsUUID() branchId: string;
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 120) name: string;
}

export class UpdateQueueDto extends QueueConfigFields {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(1, 120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateServiceDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 120) name: string;
  @ApiPropertyOptional() @ValidateIf((_o, v) => v !== null && v !== undefined) @IsInt() @Min(1) @Max(480) durationMinutes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100000) sortOrder?: number;
}

export class UpdateServiceDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(1, 120) name?: string;
  @ApiPropertyOptional() @ValidateIf((_o, v) => v !== null && v !== undefined) @IsInt() @Min(1) @Max(480) durationMinutes?: number | null;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(100000) sortOrder?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class CreateResourceDto {
  @ApiProperty() @Transform(trim) @IsString() @Length(1, 120) name: string;
  @ApiProperty({ enum: ['counter', 'table', 'provider'] }) @IsIn(['counter', 'table', 'provider']) type: 'counter' | 'table' | 'provider';
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) capacity?: number;
}

export class UpdateResourceDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(1, 120) name?: string;
  @ApiPropertyOptional({ enum: ['counter', 'table', 'provider'] }) @IsOptional() @IsIn(['counter', 'table', 'provider']) type?: 'counter' | 'table' | 'provider';
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) @Max(100) capacity?: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ResourceAvailabilityDto {
  @ApiProperty() @IsBoolean() isActive: boolean;
}
