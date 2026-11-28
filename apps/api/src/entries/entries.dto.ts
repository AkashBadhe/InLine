import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEmail, IsIn, IsInt, IsOptional, IsString, IsUUID, MaxLength, Max, Min } from 'class-validator';

const trim = ({ value }: { value: unknown }) => (typeof value === 'string' ? value.trim() : value);

export class JoinDto {
  @IsString() @MaxLength(200) @Transform(trim) name: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @Transform(trim) @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsUUID() serviceId?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) partySize?: number;
  @IsOptional() @IsString() @MaxLength(10) locale?: string;
  @IsOptional() @IsUUID() clientRequestId?: string;
}

export class AddEntryDto extends JoinDto {
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(0) @Max(9) priority?: number;
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(500) notes?: string;
}

export class CallNextDto {
  @IsOptional() @IsUUID() resourceId?: string;
}

export class StartDto {
  @IsOptional() @IsUUID() resourceId?: string;
}

export class RestoreDto {
  @IsOptional() @IsIn(['end', 'original']) placement?: 'end' | 'original';
}

export class PatchEntryDto {
  @IsOptional() @IsInt() @Min(0) @Max(9) priority?: number;
  @IsOptional() @IsString() @MaxLength(500) notes?: string;
  @IsOptional() @IsInt() @Min(1) @Max(100) partySize?: number;
  @IsOptional() @IsUUID() serviceId?: string;
}

export class ListEntriesQuery {
  @IsOptional() @IsString() @MaxLength(100) status?: string;
  @IsOptional() @IsString() @MaxLength(100) search?: string;
  @IsOptional() @IsString() @MaxLength(10) from?: string;
  @IsOptional() @IsString() @MaxLength(10) to?: string;
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(1) @Max(200) limit?: number;
  @IsOptional() @Transform(({ value }) => parseInt(value, 10)) @IsInt() @Min(0) offset?: number;
}
