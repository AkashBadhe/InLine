import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsEmail, IsOptional, IsString, Length, MaxLength, ValidateIf } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class UpdateTenantDto {
  @ApiPropertyOptional() @IsOptional() @Transform(trim) @IsString() @Length(2, 120) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(64) timezone?: string;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(10) defaultLocale?: string;
  @ApiPropertyOptional() @ValidateIf((_o, v) => v !== null && v !== undefined) @IsEmail() @MaxLength(254) contactEmail?: string | null;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(32) contactPhone?: string | null;
}

export class UpdateNotificationSettingsDto {
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) enabledTypes: string[];
  @IsArray() @ArrayMaxSize(10) @IsString({ each: true }) enabledChannels: string[];
}
