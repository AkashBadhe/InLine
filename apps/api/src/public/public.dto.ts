import { Type } from 'class-transformer';
import { IsString, MaxLength, ValidateNested } from 'class-validator';

export class PushKeysDto {
  @IsString() @MaxLength(128) p256dh: string;
  @IsString() @MaxLength(64) auth: string;
}

export class PushSubscriptionDto {
  @IsString() @MaxLength(2048) endpoint: string;
  @ValidateNested() @Type(() => PushKeysDto) keys: PushKeysDto;
}

export class LocaleDto {
  @IsString() @MaxLength(10) locale: string;
}
