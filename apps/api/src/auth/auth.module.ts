import { Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { AuthLookup } from './auth-lookup.resolver';
import { JwtStrategy } from './strategies/jwt.strategy';
import { GoogleStrategy } from './google/google.strategy';
import { GoogleStateService } from './google/google-state.service';
import { GoogleAccountService } from './google/google-account.service';
import { User } from '../user/user.entity';
import { RefreshToken } from '../user/refresh-token.entity';
import { TenantModule } from '../tenant/tenant.module';

@Module({
  imports: [
    PassportModule,
    JwtModule.register({}),
    TypeOrmModule.forFeature([User, RefreshToken]),
    TenantModule,
  ],
  controllers: [AuthController],
  providers: [AuthService, AuthLookup, JwtStrategy, GoogleStrategy, GoogleStateService, GoogleAccountService],
  exports: [AuthService, JwtModule],
})
export class AuthModule {}
